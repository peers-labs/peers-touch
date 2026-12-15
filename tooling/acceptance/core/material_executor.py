"""Generic planner-driven material acceptance executor.

This is the execution orchestrator for the material-driven acceptance
architecture (see ``docs/architecture/engineering/material-atlas/``).  It is a
separate, generic orchestrator: it consumes a :func:`material_planner.build_plan`
dict and drives readiness -> runner -> technique/timing recording.  It is **not**
a rewrite of ``tooling/scripts/acceptance-run.py`` and it does not implement a
second readiness admission chain -- readiness is evaluated by
:func:`tooling.acceptance.core.readiness.evaluate_readiness` (or an injected
replacement).

The executor is pure and deterministic given injected ``clock`` / ``runner`` /
``readiness_runner`` callables:

* the default runner never shells out -- it raises
  :class:`ExecutorRunnerNotConfigured` with code
  ``EXECUTOR_RUNNER_NOT_CONFIGURED``;
* the default readiness runs in synthetic mode (all host-dependent checks
  skip) so importing, dry runs and unit tests never touch the host;
* ``execute=False`` (default) performs a dry orchestration and never invokes
  the runner.

A production Chat run still needs a thin adapter mapping ``runner(gate_id,
context)`` to the existing legacy Gate entrypoint; that adapter is business
wiring and is intentionally absent from this Infra increment.

Totals semantics (all over requirement -> gate coverage rows in
``results``):

* ``planned`` / ``passed`` / ``failed`` / ``skipped`` count coverage rows and
  therefore satisfy ``passed + failed + skipped == planned``;
* ``readinessBlocked`` is the subset of skipped rows blocked by readiness;
* ``executed`` is the number of distinct Gate runner invocations (shared gates
  are invoked once but keep one coverage row per requirement).

The plan-level item count remains available as ``plan["totals"]["planned"]``
from the planner.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

from .evidence_gap_detector import compare_technique
from .execution_cost_ledger import build_cost_ledger
from .readiness import evaluate_readiness

EXECUTOR_SCHEMA_VERSION = "material-execution-report/1"

MODE_DRY_RUN = "DRY_RUN"
MODE_EXECUTE = "EXECUTE"

STATUS_PASSED = "passed"
STATUS_FAILED = "failed"
STATUS_SKIPPED = "skipped"

SKIP_READINESS_BLOCKED = "readiness-blocked"
SKIP_DRY_RUN = "dry-run"
SKIP_GATE_UNRESOLVED = "gate-unresolved"

CODE_RUNNER_NOT_CONFIGURED = "EXECUTOR_RUNNER_NOT_CONFIGURED"
CODE_READINESS_BLOCKED = "READINESS_BLOCKED"
CODE_READINESS_CHECK_ERROR = "READINESS_CHECK_ERROR"
CODE_RUNNER_ERROR = "GATE_RUNNER_ERROR"
CODE_GATE_UNRESOLVED = "GATE_NOT_RESOLVED"
CODE_ARTIFACT_SINK_ERROR = "ARTIFACT_SINK_ERROR"

# Design §7 stage vocabulary projected by this increment.  Only stages present
# in the outcome/context or genuinely observed by the executor are emitted;
# anything else is dropped rather than fabricated.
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

ALLOWED_STAGES: tuple[str, ...] = (
    STAGE_CANDIDATE_RESOLVED,
    STAGE_PREFLIGHT_READY,
    STAGE_BUILD_START,
    STAGE_BUILD_END,
    STAGE_DEPLOY_START,
    STAGE_DEPLOY_END,
    STAGE_LOGIN_START,
    STAGE_LOGIN_END,
    STAGE_FIRST_PRODUCT_ACTION,
    STAGE_FIRST_RECEIVER_ASSERTION,
    STAGE_GATE_FINISHED,
    STAGE_CLEANUP_FINISHED,
)
_STAGE_SET = frozenset(ALLOWED_STAGES)
_EXECUTOR_STAMPED_STAGES = frozenset(
    {STAGE_CANDIDATE_RESOLVED, STAGE_PREFLIGHT_READY, STAGE_GATE_FINISHED}
)

_PASS_STATUSES = frozenset({"passed", "pass", "ok", "success", "succeeded", "functional_pass"})
_SKIP_STATUSES = frozenset({"skipped", "skip", "not-run", "not_run"})


class MaterialExecutorError(RuntimeError):
    """Typed executor failure."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class ExecutorRunnerNotConfigured(MaterialExecutorError):
    """Raised by the placeholder runner when no real runner is injected."""

    def __init__(self) -> None:
        super().__init__(
            CODE_RUNNER_NOT_CONFIGURED,
            "no gate runner is configured; inject a runner(gate_id, context) adapter "
            "before execute=True (dry-run never invokes the runner)",
        )


# ---------------------------------------------------------------------------
# Defaults
# ---------------------------------------------------------------------------


def default_clock() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def default_runner(gate_id: str, context: Mapping[str, Any]) -> dict[str, Any]:
    """Placeholder runner: fail closed, never shell out."""
    raise ExecutorRunnerNotConfigured()


def default_readiness_runner(context: Mapping[str, Any]) -> dict[str, Any]:
    """Synthetic readiness evaluation.

    The executor deliberately omits ``repo_root``/Profile/URL from the context
    it builds, so the host-dependent readiness checks skip instead of probing
    the machine.  The production adapter injects a readiness runner bound to the
    real workspace/Profile/probe readers.
    """
    return evaluate_readiness(dict(context))


def plan_digest(plan: Mapping[str, Any]) -> str:
    """Stable sha256 digest of the canonical plan content."""
    canonical = json.dumps(plan, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def report_to_json(report: Mapping[str, Any]) -> str:
    return json.dumps(report, ensure_ascii=False, indent=2, sort_keys=False) + "\n"


def summary_text(report: Mapping[str, Any]) -> str:
    totals = report.get("totals", {})
    lines = [
        "Material Execution Report",
        f"schema: {report.get('schemaVersion')} mode: {report.get('mode')} "
        f"planDigest: {str(report.get('planDigest', ''))[:12]}",
        (
            "totals: "
            f"planned={totals.get('planned')} readinessBlocked={totals.get('readinessBlocked')} "
            f"executed={totals.get('executed')} passed={totals.get('passed')} "
            f"failed={totals.get('failed')} skipped={totals.get('skipped')}"
        ),
    ]
    codes: dict[str, int] = {}
    for finding in report.get("findings", []):
        code = str(finding.get("code") or "UNKNOWN")
        codes[code] = codes.get(code, 0) + 1
    if codes:
        lines.append("findings: " + json.dumps(dict(sorted(codes.items())), ensure_ascii=False, sort_keys=True))
    else:
        lines.append("findings: 0")
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------------------
# Normalization helpers
# ---------------------------------------------------------------------------


def _as_mapping(value: Any) -> dict[str, Any]:
    if isinstance(value, Mapping):
        return dict(value)
    if value is None:
        return {}
    if hasattr(value, "__dict__"):
        return {key: item for key, item in vars(value).items() if not key.startswith("_")}
    if isinstance(value, (list, tuple)):
        return {"records": list(value)}
    return {"value": value}


def _normalize_status(raw_status: Any) -> str:
    status = str(raw_status or "").strip().lower()
    if status in _PASS_STATUSES:
        return STATUS_PASSED
    if status in _SKIP_STATUSES:
        return STATUS_SKIPPED
    # failed/error/blocked/unknown all fail the row tally; the raw status is
    # preserved on the row for diagnosis.
    return STATUS_FAILED


def _readiness_projection(report: Any) -> tuple[bool, list[dict[str, str]], dict[str, Any]]:
    """Return (ready, typed blockers, raw report mapping)."""
    if report is None:
        return False, [{"code": CODE_READINESS_CHECK_ERROR, "message": "readiness runner returned no report"}], {}
    report_map = _as_mapping(report)
    blockers: list[dict[str, str]] = []
    raw_blockers = report_map.get("blockers")
    if isinstance(raw_blockers, list):
        for blocker in raw_blockers:
            if isinstance(blocker, Mapping):
                blockers.append(
                    {
                        "code": str(blocker.get("code") or "READINESS_BLOCKER"),
                        "message": str(blocker.get("message") or ""),
                    }
                )
            elif isinstance(blocker, str) and blocker.strip():
                blockers.append({"code": blocker.strip(), "message": ""})
    for code in report_map.get("blockerCodes") or []:
        if isinstance(code, str) and code and not any(item["code"] == code for item in blockers):
            blockers.append({"code": code, "message": ""})
    ready_flag = report_map.get("ready")
    if not blockers and ready_flag is False:
        blockers.append({"code": "READINESS_NOT_READY", "message": str(report_map.get("summary") or "readiness reported not ready")})
    ready = not blockers
    projection = {
        "ready": ready,
        "blockerCodes": [item["code"] for item in blockers],
        "blockers": blockers,
        "summary": str(report_map.get("summary") or ""),
    }
    return ready, blockers, projection


def _extract_outcome_timings(outcome: Mapping[str, Any]) -> dict[str, Any]:
    raw: Any = None
    for key in ("timings", "stageTimestamps", "stageTimings", "stages"):
        candidate = outcome.get(key)
        if isinstance(candidate, Mapping):
            raw = candidate
            break
    timings: dict[str, Any] = {}
    if isinstance(raw, Mapping):
        for stage in ALLOWED_STAGES:
            if stage in raw:
                value = raw[stage]
                if isinstance(value, (str, int, float)) and not isinstance(value, bool):
                    timings[stage] = value
    return timings


def _extract_evidence_refs(outcome: Mapping[str, Any], sink_result: Any = None) -> list[Any]:
    refs: list[Any] = []
    seen: set[str] = set()

    def add(value: Any) -> None:
        if value is None:
            return
        if isinstance(value, (list, tuple)):
            for item in value:
                add(item)
            return
        if isinstance(value, Mapping):
            ref = value.get("ref") or value.get("path") or value.get("id") or value.get("uri")
            key = json.dumps(value, sort_keys=True, ensure_ascii=False, default=str)
            if key not in seen:
                seen.add(key)
                refs.append(dict(value))
            return
        text = str(value)
        if text and text not in seen:
            seen.add(text)
            refs.append(text)

    add(outcome.get("evidenceRefs"))
    add(outcome.get("evidence_refs"))
    artifacts = outcome.get("artifacts")
    if artifacts is not None:
        add(artifacts)
    evidence = outcome.get("evidence")
    if isinstance(evidence, list):
        add(evidence)
    elif isinstance(evidence, Mapping):
        # EvidenceReport.evidence is a key -> artifact map.
        add(list(evidence.values()))
    add(sink_result)
    return refs


def _declared_technique(card: Mapping[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(card, Mapping):
        return None
    action = card.get("action") if isinstance(card.get("action"), Mapping) else {}
    return {
        "driver": action.get("driver"),
        "method": action.get("method"),
        "identity": action.get("identity"),
    }


def _run_readiness(
    readiness_runner: Callable[[Mapping[str, Any]], Any],
    context: Mapping[str, Any],
) -> Any:
    try:
        return readiness_runner(dict(context))
    except Exception as error:  # noqa: BLE001 - one readiness failure blocks the item
        return {
            "ready": False,
            "blockers": [
                {
                    "code": getattr(error, "code", CODE_READINESS_CHECK_ERROR),
                    "message": f"readiness runner raised {type(error).__name__}: {str(error)[:200]}",
                }
            ],
            "summary": "readiness evaluation failed closed",
        }


def _invoke_runner(
    runner: Callable[[str, Mapping[str, Any]], Any],
    gate_id: str,
    context: Mapping[str, Any],
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Invoke the runner, normalizing raised errors to an error outcome."""
    try:
        outcome = _as_mapping(runner(gate_id, dict(context)))
        return outcome, None
    except Exception as error:  # noqa: BLE001 - recorded per gate, never kills the plan
        code = getattr(error, "code", CODE_RUNNER_ERROR)
        error_outcome = {
            "status": "failed",
            "errorCode": code,
            "errorType": type(error).__name__,
            "error": str(error)[:300],
        }
        return error_outcome, {
            "code": str(code),
            "errorType": type(error).__name__,
            "message": str(error)[:300],
        }


# ---------------------------------------------------------------------------
# Main entrypoint
# ---------------------------------------------------------------------------


def execute_plan(
    plan: Mapping[str, Any],
    *,
    root: str | Path | None = None,
    runner: Callable[[str, Mapping[str, Any]], Any] | None = None,
    readiness_runner: Callable[[Mapping[str, Any]], Any] | None = None,
    clock: Callable[[], Any] | None = None,
    artifact_sink: Callable[[str, Mapping[str, Any], Mapping[str, Any]], Any] | None = None,
    execute: bool = False,
    gate_catalog: Mapping[str, Any] | None = None,
    suite_reuse_observations: Mapping[str, Any] | Sequence[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Orchestrate the deterministic material plan.

    See module docstring for the execution model.  Returns an
    :class:`ExecutionReport`-shaped dict.
    """
    if not isinstance(plan, Mapping):
        raise MaterialExecutorError("PLAN_INVALID", "plan must be a mapping produced by material_planner")

    clock_fn = clock or default_clock
    readiness_fn = readiness_runner or default_readiness_runner
    effective_runner = runner or default_runner
    mode = MODE_EXECUTE if execute else MODE_DRY_RUN
    digest = plan_digest(plan)

    items = [
        item
        for item in plan.get("items", []) or []
        if isinstance(item, Mapping) and item.get("plannedExecution") is True
    ]

    results: list[dict[str, Any]] = []
    findings: list[dict[str, Any]] = []
    gate_cache: dict[str, dict[str, Any]] = {}
    distinct_runner_calls = 0

    totals = {
        "planned": 0,
        "readinessBlocked": 0,
        "executed": 0,
        "passed": 0,
        "failed": 0,
        "skipped": 0,
    }

    def add_finding(finding: Mapping[str, Any]) -> None:
        findings.append(dict(finding))

    for item in items:
        requirement_id = str(item.get("requirementId") or "")
        domain = str(item.get("domain") or "")
        priority = str(item.get("priority") or "")
        card = item.get("techniqueCard") if isinstance(item.get("techniqueCard"), Mapping) else None
        declared = _declared_technique(card)
        capability_info = item.get("readiness") if isinstance(item.get("readiness"), Mapping) else {}
        capabilities = capability_info.get("requestedCapabilities") or []
        gate_ids = [str(gate_id) for gate_id in item.get("gateIds", []) if gate_id]

        candidate_ts = clock_fn()
        readiness_context = {
            "mode": "acceptance" if execute else "development",
            "requested_capabilities": list(capabilities),
            "target": requirement_id,
            "domain": domain,
            "priority": priority,
        }
        readiness_report = _run_readiness(readiness_fn, readiness_context)
        ready, blocker_entries, readiness_projection = _readiness_projection(readiness_report)
        preflight_ts = clock_fn()
        item_timings = {
            STAGE_CANDIDATE_RESOLVED: candidate_ts,
            STAGE_PREFLIGHT_READY: preflight_ts,
        }

        base_context = {
            "planDigest": digest,
            "requirementId": requirement_id,
            "domain": domain,
            "priority": priority,
            "techniqueClass": item.get("techniqueClass"),
            "techniqueCard": card,
            "requestedCapabilities": list(capabilities),
            "readiness": readiness_report if isinstance(readiness_report, Mapping) else {"raw": readiness_report},
            "root": str(root) if root is not None else None,
            "mode": mode,
        }

        for gate_id in gate_ids:
            totals["planned"] += 1
            row_gaps: list[dict[str, Any]] = []

            # Optional catalog resolution (the CLI supplies the real catalog so
            # dangling references fail closed instead of reaching a runner).
            if gate_catalog is not None and gate_id not in gate_catalog:
                totals["skipped"] += 1
                row_gaps.append(
                    {
                        "code": CODE_GATE_UNRESOLVED,
                        "severity": "blocker",
                        "message": f"gate {gate_id} is absent from the gate catalog",
                        "evidence": {"gateId": gate_id},
                    }
                )
                results.append(
                    _build_row(
                        requirement_id, gate_id, STATUS_SKIPPED, SKIP_GATE_UNRESOLVED,
                        readiness_projection, declared, None, dict(item_timings),
                        row_gaps, [],
                    )
                )
                add_finding(row_gaps[-1])
                continue

            if not ready:
                totals["skipped"] += 1
                totals["readinessBlocked"] += 1
                blocker_codes = [entry["code"] for entry in blocker_entries]
                gap = {
                    "code": CODE_READINESS_BLOCKED,
                    "severity": "blocker",
                    "message": "readiness blockers prevent Gate execution",
                    "evidence": {"gateId": gate_id, "blockerCodes": blocker_codes},
                }
                row_gaps.append(gap)
                results.append(
                    _build_row(
                        requirement_id, gate_id, STATUS_SKIPPED, SKIP_READINESS_BLOCKED,
                        readiness_projection, declared, None, dict(item_timings),
                        row_gaps, [],
                    )
                )
                add_finding(gap)
                continue

            if not execute:
                totals["skipped"] += 1
                results.append(
                    _build_row(
                        requirement_id, gate_id, STATUS_SKIPPED, SKIP_DRY_RUN,
                        readiness_projection, declared, None, dict(item_timings),
                        [], [],
                    )
                )
                continue

            # Execute mode: dedupe runner invocations per distinct gate while
            # keeping one coverage row per requirement -> gate mapping.
            if gate_id not in gate_cache:
                gate_context = dict(base_context)
                gate_context["gateId"] = gate_id
                gate_context["gateIds"] = list(gate_ids)
                outcome, raised_error = _invoke_runner(effective_runner, gate_id, gate_context)
                distinct_runner_calls += 1

                shared = _build_gate_execution(
                    gate_id,
                    outcome,
                    raised_error,
                    card,
                    clock_fn,
                    artifact_sink,
                    gate_context,
                )
                gate_cache[gate_id] = shared
            else:
                shared = gate_cache[gate_id]

            status = shared["status"]
            totals[status] = totals.get(status, 0) + 1
            row_gaps.extend(shared["gaps"])
            for gap in shared["gaps"]:
                add_finding(gap)
            timings = dict(item_timings)
            timings.update(shared["timings"])
            results.append(
                _build_row(
                    requirement_id, gate_id, status, shared.get("skipCode"),
                    readiness_projection, declared, shared["technique"], timings,
                    row_gaps, shared["evidenceRefs"], error_code=shared.get("errorCode"),
                    suite_reuse=shared.get("suiteReuse"),
                )
            )

    totals["executed"] = distinct_runner_calls
    cost_ledger = build_cost_ledger(
        results,
        suite_reuse_observations=suite_reuse_observations,
    )
    # Malformed optional reuse telemetry is surfaced, never silently dropped and
    # never allowed to fabricate a warm-reuse metric.
    suite_section = cost_ledger.get("suiteReuse") or {}
    for invalid in suite_section.get("invalid", []):
        add_finding(
            {
                "code": invalid.get("code", "SUITE_REUSE_OBSERVATION_INVALID"),
                "severity": "soft",
                "message": f"suite reuse observation rejected: {invalid.get('detail', '')}",
            }
        )
    report = {
        "schemaVersion": EXECUTOR_SCHEMA_VERSION,
        "planDigest": digest,
        "mode": mode,
        "totals": totals,
        "costLedger": cost_ledger,
        "results": results,
        "findings": findings,
    }
    return report


def _build_gate_execution(
    gate_id: str,
    outcome: Mapping[str, Any],
    raised_error: Mapping[str, Any] | None,
    card: Mapping[str, Any] | None,
    clock_fn: Callable[[], Any],
    artifact_sink: Callable[..., Any] | None,
    context: Mapping[str, Any],
) -> dict[str, Any]:
    status = _normalize_status(outcome.get("status"))
    error_code = outcome.get("errorCode") if isinstance(outcome.get("errorCode"), str) else None
    skip_code = None
    if status == STATUS_SKIPPED:
        skip_code = str(outcome.get("code") or outcome.get("skipCode") or "runner-skipped")

    gaps: list[dict[str, Any]] = []
    if raised_error is not None:
        error_code = raised_error["code"]
        gaps.append(
            {
                "code": raised_error["code"],
                "severity": "hard",
                "message": f"runner for gate {gate_id} failed: {raised_error['message']}",
                "evidence": {"gateId": gate_id, "errorType": raised_error["errorType"]},
            }
        )

    # Technique capture + declared comparison.
    actual = outcome.get("actualTechnique")
    if actual is None:
        actual = outcome.get("actual_technique")
    comparison = compare_technique(card, actual) if card is not None else None
    technique_view: dict[str, Any] = {
        "declared": _declared_technique(card),
        "actual": comparison["actual"] if comparison else (actual if actual is not None else None),
        "match": comparison["match"] if comparison else None,
    }
    if comparison is not None and comparison["match"] is False:
        gaps.append(
            {
                "code": "TECHNIQUE_MISMATCH",
                "severity": "hard",
                "message": f"gate {gate_id} recorded an actual technique inconsistent with its card",
                "evidence": {
                    "gateId": gate_id,
                    "declared": comparison["declared"],
                    "actual": comparison["actual"],
                },
            }
        )
        # §8: a runtime technique mismatch fails the Gate even when the runner
        # reported success; the raw outcome status remains available upstream.
        if status == STATUS_PASSED:
            status = STATUS_FAILED
            if not error_code:
                error_code = "TECHNIQUE_MISMATCH"

    # Timings: whitelisted outcome stages plus executor-observed gate finish.
    timings = _extract_outcome_timings(outcome)
    if STAGE_GATE_FINISHED not in timings:
        timings[STAGE_GATE_FINISHED] = clock_fn()

    sink_result: Any = None
    if artifact_sink is not None:
        try:
            sink_result = artifact_sink(gate_id, dict(context), dict(outcome))
        except Exception as error:  # noqa: BLE001 - sink failure is recorded, not swallowed
            gaps.append(
                {
                    "code": CODE_ARTIFACT_SINK_ERROR,
                    "severity": "soft",
                    "message": f"artifact sink failed for gate {gate_id}: {type(error).__name__}: {str(error)[:200]}",
                    "evidence": {"gateId": gate_id},
                }
            )

    evidence_refs = _extract_evidence_refs(outcome, sink_result)
    # Optional Suite Runtime reuse observation carried by the gate adapter.
    # It is projected into the cost ledger; absence keeps the legacy shape.
    suite_reuse = outcome.get("suiteReuse")
    if suite_reuse is None:
        suite_reuse = outcome.get("suiteRuntimeReport")
    return {
        "status": status,
        "skipCode": skip_code,
        "errorCode": error_code,
        "timings": timings,
        "technique": technique_view,
        "gaps": gaps,
        "evidenceRefs": evidence_refs,
        "suiteReuse": suite_reuse,
    }


def _build_row(
    requirement_id: str,
    gate_id: str,
    status: str,
    skip_code: str | None,
    readiness: Mapping[str, Any],
    declared: Mapping[str, Any] | None,
    technique: Mapping[str, Any] | None,
    timings: Mapping[str, Any],
    gaps: list[dict[str, Any]],
    evidence_refs: Sequence[Any],
    *,
    error_code: str | None = None,
    suite_reuse: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    if technique is None:
        technique = {"declared": declared, "actual": None, "match": None}
    row: dict[str, Any] = {
        "requirementId": requirement_id,
        "gateId": gate_id,
        "status": status,
        "readiness": readiness,
        "technique": technique,
        "timings": dict(timings),
        "gaps": gaps,
        "evidenceRefs": list(evidence_refs),
    }
    if status == STATUS_SKIPPED and skip_code:
        row["skipCode"] = skip_code
    if error_code:
        row["errorCode"] = error_code
    if suite_reuse is not None:
        row["suiteReuse"] = suite_reuse
    return row
