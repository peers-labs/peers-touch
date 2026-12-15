"""Quantified execution cost ledger (acceptance-process.md §7).

The ledger turns the stage timestamps already recorded on material executor
rows into a burn-vs-eat accounting:

* preparation cost  = readiness + build + deploy + login segments;
* product cost      = first real product action -> receiver readback and the
  readback -> gate-finished verification tail;
* wall time         = candidate-resolved -> gate-finished when both endpoints
  share one clock domain.

Fail-safe rules:

* timestamps may be ISO-8601 strings (the default executor clock) or numeric
  seconds (an injected monotonic/epoch clock). Two endpoints are only compared
  when they are the same kind, so an executor ISO clock is never subtracted
  from a subprocess monotonic clock;
* negative or non-finite segments are dropped, never reported as zero;
* rows are de-duplicated by gate id because one real Gate run can back many
  requirement->gate coverage rows.

This module is generic Infra: it classifies time, it does not judge product
behaviour or manufacture stages that were not observed.
"""

from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime
from typing import Any, Mapping, Sequence

from .errors import SuiteRuntimeError
from .suite_runtime import EXPENSIVE_ACTIONS, SuiteRuntimeAction

LEDGER_SCHEMA = "execution-cost-ledger/1"
SUITE_REUSE_SUMMARY_SCHEMA = "suite-reuse-summary/1"
SUITE_REUSE_SECTION_SCHEMA = "suite-reuse-ledger/1"
SUITE_REUSE_KEY_SCHEMA = "suite-reuse-key/1"

CATEGORY_PREPARATION = "preparation"
CATEGORY_PRODUCT = "product"
CATEGORY_LIFECYCLE = "lifecycle"

# Stable reuse decision codes. They are evidence vocabulary, never business
# scenario names, and are consumed by synthetic tests and MAT-T4 evidence.
REUSE_DECISION_REUSE = "REUSE"
REUSE_DECISION_PROVISION = "PROVISION"
REUSE_REASON_NO_WARM_SUITE = "NO_WARM_SUITE"
REUSE_REASON_IDENTITY_CHANGED = "SOURCE_IDENTITY_CHANGED"
REUSE_REASON_REPORT_NOT_PROVEN = "SUITE_REPORT_NOT_PROVEN"
REUSE_REASON_CONTRACT_CHANGED = "SUITE_CONTRACT_CHANGED"
REUSE_REASON_MATCH = "IDENTITY_AND_CONTRACT_MATCH"

_SOURCE_DIGEST_LENGTHS = frozenset({40, 64})

# Ordered disjoint segments. start/end are stage vocabulary from
# material_executor. Segment names are stable for dashboards.
SEGMENTS: tuple[tuple[str, str, str, str], ...] = (
    ("readiness", "candidate-resolved", "preflight-ready", CATEGORY_PREPARATION),
    ("build", "build-start", "build-end", CATEGORY_PREPARATION),
    ("deploy", "deploy-start", "deploy-end", CATEGORY_PREPARATION),
    ("login", "login-start", "login-end", CATEGORY_PREPARATION),
    ("product-action-readback", "first-product-action", "first-receiver-assertion", CATEGORY_PRODUCT),
    ("product-verification-tail", "first-receiver-assertion", "gate-finished", CATEGORY_PRODUCT),
)

_PREPARATION_SEGMENTS = {"readiness", "build", "deploy", "login"}
_PRODUCT_SEGMENTS = {"product-action-readback", "product-verification-tail"}


def _clock_kind(value: Any) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and math.isfinite(float(value)):
        return "number"
    if isinstance(value, str) and value.strip():
        return "iso"
    return None


def _to_seconds(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
        return number if math.isfinite(number) else None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            if text.endswith("Z"):
                text = text[:-1] + "+00:00"
            return datetime.fromisoformat(text).timestamp()
        except ValueError:
            return None
    return None


def _segment_seconds(timings: Mapping[str, Any], start: str, end: str) -> float | None:
    if start not in timings or end not in timings:
        return None
    start_value, end_value = timings[start], timings[end]
    # Never mix clock domains (ISO executor clock vs numeric subprocess clock).
    if _clock_kind(start_value) != _clock_kind(end_value):
        return None
    start_seconds = _to_seconds(start_value)
    end_seconds = _to_seconds(end_value)
    if start_seconds is None or end_seconds is None:
        return None
    delta = end_seconds - start_seconds
    if not math.isfinite(delta) or delta < 0:
        return None
    return round(delta, 3)


def _wall_seconds(timings: Mapping[str, Any]) -> float | None:
    start = timings.get("candidate-resolved")
    end = timings.get("gate-finished")
    if start is None or end is None:
        return None
    if _clock_kind(start) != _clock_kind(end):
        return None
    return _segment_seconds(timings, "candidate-resolved", "gate-finished")


def _richest_timings(rows: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Pick one timings map per gate: the one covering the most stages."""
    best: dict[str, Any] = {}
    best_score = -1
    for row in rows:
        timings = row.get("timings")
        if not isinstance(timings, Mapping):
            continue
        score = sum(1 for value in timings.values() if value not in (None, ""))
        if score > best_score:
            best_score = score
            best = dict(timings)
    return best


def build_cost_ledger(
    results: Sequence[Mapping[str, Any]],
    *,
    suite_reuse_observations: Any = None,
) -> dict[str, Any]:
    """Aggregate per-gate stage costs from executor result rows.

    Suite-scoped warm reuse is an optional additive section. Observations may
    arrive explicitly or be carried on result rows as ``suiteReuse``; they are
    pure projections of the existing Suite Runtime report/reuse observation,
    never a second state ledger.
    """
    by_gate: dict[str, list[Mapping[str, Any]]] = {}
    for row in results:
        gate_id = str(row.get("gateId") or "")
        if not gate_id:
            continue
        by_gate.setdefault(gate_id, []).append(row)

    segments_out: list[dict[str, Any]] = []
    totals = {
        "readinessSeconds": 0.0,
        "buildSeconds": 0.0,
        "deploySeconds": 0.0,
        "loginSeconds": 0.0,
        "preparationSeconds": 0.0,
        "productActionSeconds": 0.0,
        "productVerificationSeconds": 0.0,
        "productSeconds": 0.0,
        "wallSeconds": 0.0,
    }
    gates_with_wall = 0

    for gate_id, rows in sorted(by_gate.items()):
        timings = _richest_timings(rows)
        for segment, start, end, category in SEGMENTS:
            seconds = _segment_seconds(timings, start, end)
            if seconds is None:
                continue
            segments_out.append(
                {"gateId": gate_id, "segment": segment, "category": category, "seconds": seconds}
            )
            if segment == "readiness":
                totals["readinessSeconds"] += seconds
            elif segment == "build":
                totals["buildSeconds"] += seconds
            elif segment == "deploy":
                totals["deploySeconds"] += seconds
            elif segment == "login":
                totals["loginSeconds"] += seconds
            elif segment == "product-action-readback":
                totals["productActionSeconds"] += seconds
            elif segment == "product-verification-tail":
                totals["productVerificationSeconds"] += seconds

        wall = _wall_seconds(timings)
        if wall is not None:
            totals["wallSeconds"] += wall
            gates_with_wall += 1

    totals["preparationSeconds"] = round(
        totals["readinessSeconds"] + totals["buildSeconds"]
        + totals["deploySeconds"] + totals["loginSeconds"],
        3,
    )
    totals["productSeconds"] = round(
        totals["productActionSeconds"] + totals["productVerificationSeconds"], 3
    )
    for key in (
        "readinessSeconds", "buildSeconds", "deploySeconds", "loginSeconds",
        "productActionSeconds", "productVerificationSeconds", "wallSeconds",
    ):
        totals[key] = round(totals[key], 3)

    preparation_share: float | None = None
    accounted = totals["preparationSeconds"] + totals["productSeconds"]
    if accounted > 0:
        preparation_share = round(totals["preparationSeconds"] / accounted, 4)

    suite_observations: list[Any] = []
    if suite_reuse_observations is not None:
        if isinstance(suite_reuse_observations, (list, tuple)):
            suite_observations.extend(suite_reuse_observations)
        else:
            suite_observations.append(suite_reuse_observations)
    for row in results:
        if not isinstance(row, Mapping):
            continue
        carried = row.get("suiteReuse")
        if carried is not None:
            suite_observations.append(carried)

    return {
        "schemaVersion": LEDGER_SCHEMA,
        "gateCount": len(by_gate),
        "gatesWithWallTime": gates_with_wall,
        "totals": totals,
        "preparationShare": preparation_share,
        "segments": segments_out,
        "suiteReuse": build_suite_reuse_section(suite_observations),
    }


# ---------------------------------------------------------------------------
# Suite-scoped warm reuse (MAT-T3)
# ---------------------------------------------------------------------------
#
# These functions are a pure projection over the existing Suite Runtime
# contract (``core.suite_runtime``) and its reports. They do not own a second
# state ledger: the SuiteRuntimeLedger remains the only lifecycle/state owner,
# and the cost ledger only summarizes the reuse evidence it already produced.


def _canonical_digest(value: Any) -> str:
    encoded = json.dumps(
        value, ensure_ascii=True, separators=(",", ":"), sort_keys=True, default=str,
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _valid_source_digest(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise SuiteRuntimeError(
            "SUITE_REUSE_IDENTITY_INVALID",
            "sourceDigest must be a non-empty Git SHA-1 or SHA-256",
        )
    digest = value.strip()
    if (
        len(digest) not in _SOURCE_DIGEST_LENGTHS
        or any(character not in "0123456789abcdef" for character in digest)
    ):
        raise SuiteRuntimeError(
            "SUITE_REUSE_IDENTITY_INVALID",
            "sourceDigest must be a lowercase Git SHA-1 or SHA-256",
        )
    return digest


def build_suite_reuse_key(
    *,
    source_digest: Any,
    fixture_epoch: Any,
    commit: Any = None,
    closure_digest: Any = None,
    build_input_key: Mapping[str, Any] | None = None,
    entry_check_id: Any = None,
) -> dict[str, Any]:
    """Project every source identity dimension a warm suite reuse must match.

    ``sourceDigest`` is mandatory (the Suite Runtime source identity). ``commit``
    is accepted for callers that carry HEAD separately; when omitted it falls
    back to ``sourceDigest``. The Desktop closure digest and the full build
    input key are folded in so an unrelated-workspace change cannot invalidate
    the key while a real closure/tool/input change does.
    """
    source = _valid_source_digest(source_digest)
    if not isinstance(fixture_epoch, str) or not fixture_epoch.strip():
        raise SuiteRuntimeError(
            "SUITE_REUSE_IDENTITY_INVALID",
            "fixtureEpoch must be a non-empty string",
        )
    key: dict[str, Any] = {
        "identitySchema": SUITE_REUSE_KEY_SCHEMA,
        "sourceDigest": source,
        "commit": str(commit or source),
        "fixtureEpoch": fixture_epoch.strip(),
    }
    if closure_digest is not None and str(closure_digest).strip():
        key["closureDigest"] = str(closure_digest).strip()
    if build_input_key is not None:
        if not isinstance(build_input_key, Mapping):
            raise SuiteRuntimeError(
                "SUITE_REUSE_IDENTITY_INVALID",
                "buildInputKey must be an object",
            )
        key["buildInputKeyDigest"] = _canonical_digest(build_input_key)
    if entry_check_id is not None and str(entry_check_id).strip():
        key["entryCheckId"] = str(entry_check_id).strip()
    return key


def suite_reuse_keys_match(current: Mapping[str, Any], recorded: Mapping[str, Any]) -> bool:
    """Strict equality of two reuse identity keys; any drift invalidates reuse."""
    return dict(current) == dict(recorded)


def _key_from_suite_report(report: Mapping[str, Any]) -> dict[str, Any]:
    contract = report.get("contract")
    entry_check_id = ""
    if isinstance(contract, Mapping):
        entry_check_id = str(contract.get("entryCheckId") or "")
    return build_suite_reuse_key(
        source_digest=report.get("sourceDigest"),
        fixture_epoch=report.get("fixtureEpoch"),
        entry_check_id=entry_check_id or None,
    )


def decide_suite_reuse(
    *,
    current_key: Mapping[str, Any],
    recorded_key: Mapping[str, Any] | None = None,
    recorded_report: Mapping[str, Any] | None = None,
    expected_contract: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Pure reuse decision for a suite about to attach to warm preparation.

    The decision is fail-closed: without a matching recorded identity the
    caller must provision. A passing canonical report is additionally
    required when only a report is supplied.
    """
    if recorded_report is not None and recorded_key is None:
        recorded_key = _key_from_suite_report(recorded_report)
    if recorded_key is None:
        return {
            "decision": REUSE_DECISION_PROVISION,
            "reason": REUSE_REASON_NO_WARM_SUITE,
            "key": dict(current_key),
        }
    if not suite_reuse_keys_match(current_key, recorded_key):
        return {
            "decision": REUSE_DECISION_PROVISION,
            "reason": REUSE_REASON_IDENTITY_CHANGED,
            "key": dict(current_key),
        }
    if recorded_report is not None:
        if recorded_report.get("result") != "PASS":
            return {
                "decision": REUSE_DECISION_PROVISION,
                "reason": REUSE_REASON_REPORT_NOT_PROVEN,
                "key": dict(current_key),
            }
        if expected_contract is not None and recorded_report.get("contract") != dict(
            expected_contract
        ):
            return {
                "decision": REUSE_DECISION_PROVISION,
                "reason": REUSE_REASON_CONTRACT_CHANGED,
                "key": dict(current_key),
            }
    return {
        "decision": REUSE_DECISION_REUSE,
        "reason": REUSE_REASON_MATCH,
        "key": dict(current_key),
    }


def _as_non_negative_int(value: Any, field: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise SuiteRuntimeError(
            "SUITE_REUSE_OBSERVATION_INVALID",
            f"{field} must be a non-negative integer",
        )
    return value


def _attachment_resources(
    observation: Mapping[str, Any],
) -> list[dict[str, Any]]:
    raw_resources = observation.get("resources")
    if not isinstance(raw_resources, list) or not raw_resources:
        raise SuiteRuntimeError(
            "SUITE_REUSE_OBSERVATION_INVALID",
            "reuse observation resources must be a non-empty array",
        )
    resources: list[dict[str, Any]] = []
    for index, raw in enumerate(raw_resources):
        if not isinstance(raw, Mapping):
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_INVALID",
                f"resource {index} must be an object",
            )
        action = str(raw.get("action") or "")
        try:
            SuiteRuntimeAction(action)
        except ValueError as error:
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_INVALID",
                f"resource {index} has unsupported action {action!r}",
            ) from error
        resource_id = raw.get("resourceId")
        if not isinstance(resource_id, str) or not resource_id.strip():
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_INVALID",
                f"resource {index} resourceId must be a non-empty string",
            )
        preparations = raw.get("preparations", 1)
        if isinstance(preparations, bool) or not isinstance(preparations, int) or preparations < 1:
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_INVALID",
                f"resource {index} preparations must be a positive integer",
            )
        attachments = _as_non_negative_int(
            raw.get("attachments", 0), f"resource {index} attachments"
        )
        if attachments < preparations:
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_INVALID",
                f"resource {index} attachments cannot be below preparations",
            )
        resources.append(
            {
                "action": action,
                "resourceId": resource_id.strip(),
                "preparations": preparations,
                "attachments": attachments,
                "reuses": attachments - preparations,
            }
        )
    return resources


def _cross_check_observation(
    observation: Mapping[str, Any], report: Mapping[str, Any] | None
) -> None:
    if report is None:
        return
    for field in ("suiteRuntimeId", "sourceDigest"):
        observed = observation.get(field)
        reported = report.get(field)
        if observed is not None and reported is not None and observed != reported:
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_MISMATCH",
                f"reuse observation {field} does not match the suite runtime report",
            )


def suite_reuse_summary(
    report: Mapping[str, Any] | None = None,
    *,
    attachment_observation: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Derive suite-scope ``reuseCount`` and ``warmShare`` from evidence.

    Two grounded derivations are supported, both pure projections:

    * ``attachment_observation`` records per-resource preparation/attachment
      counts. ``reuseCount`` is the number of warm servings beyond the first
      preparation of each expensive resource and ``warmShare`` is the warm
      fraction of all preparation servings.
    * A canonical Suite Runtime report alone yields the contract-consistent
      scenario-equivalent projection: ``reuseCount = max(0, scenarios -
      provisioningRuns)`` and ``warmShare`` equals the existing contract
      ``metrics.warmReuseRate``. It never invents per-resource attachments the
      report does not carry.
    """
    if attachment_observation is not None:
        if not isinstance(attachment_observation, Mapping):
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_INVALID",
                "attachment observation must be an object",
            )
        _cross_check_observation(attachment_observation, report)
        resources = _attachment_resources(attachment_observation)
        cold_count = sum(item["preparations"] for item in resources)
        reuse_count = sum(item["reuses"] for item in resources)
        total_servings = cold_count + reuse_count
        warm_share = round(reuse_count / total_servings, 6) if total_servings else 0.0
        summary: dict[str, Any] = {
            "schemaVersion": SUITE_REUSE_SUMMARY_SCHEMA,
            "scope": "suite",
            "derivation": "attachment-observed",
            "suiteRuntimeId": attachment_observation.get("suiteRuntimeId")
            or (report or {}).get("suiteRuntimeId"),
            "sourceDigest": attachment_observation.get("sourceDigest")
            or (report or {}).get("sourceDigest"),
            "reuseCount": reuse_count,
            "coldCount": cold_count,
            "totalServings": total_servings,
            "warmShare": warm_share,
            "resources": resources,
        }
        return summary

    if not isinstance(report, Mapping):
        raise SuiteRuntimeError(
            "SUITE_REUSE_REPORT_INVALID",
            "a suite runtime report or attachment observation is required",
        )
    contract = report.get("contract")
    metrics = report.get("metrics")
    if not isinstance(contract, Mapping) or not isinstance(metrics, Mapping):
        raise SuiteRuntimeError(
            "SUITE_REUSE_REPORT_INVALID",
            "suite runtime report requires contract and metrics objects",
        )
    scenario_ids = contract.get("scenarioIds")
    if not isinstance(scenario_ids, list) or not scenario_ids:
        raise SuiteRuntimeError(
            "SUITE_REUSE_REPORT_INVALID",
            "contract.scenarioIds must be a non-empty array",
        )
    scenario_count = len(scenario_ids)
    provisioning_runs = metrics.get("provisioningRuns")
    if isinstance(provisioning_runs, bool) or not isinstance(provisioning_runs, int) or provisioning_runs < 0:
        provisioning_runs = sum(
            1
            for event in report.get("events", [])
            if isinstance(event, Mapping)
            and event.get("action") is SuiteRuntimeAction.PROVISION.value
        )
    completed = metrics.get("completedScenarios", 0)
    if isinstance(completed, bool) or not isinstance(completed, int) or completed < 0:
        completed = 0

    reuse_count = max(0, scenario_count - provisioning_runs)
    warm_rate = metrics.get("warmReuseRate")
    if (
        isinstance(warm_rate, (int, float))
        and not isinstance(warm_rate, bool)
        and math.isfinite(float(warm_rate))
        and 0 <= float(warm_rate) <= 1
    ):
        warm_share = round(float(warm_rate), 6)
    else:
        warm_share = round(reuse_count / scenario_count, 6)

    breakdown: dict[str, int] = {}
    expensive_resources = 0
    events = report.get("events")
    if isinstance(events, list):
        for event in events:
            if not isinstance(event, Mapping):
                continue
            try:
                action = SuiteRuntimeAction(event.get("action"))
            except ValueError:
                continue
            if action in EXPENSIVE_ACTIONS:
                expensive_resources += 1
                breakdown[action.value] = breakdown.get(action.value, 0) + 1

    return {
        "schemaVersion": SUITE_REUSE_SUMMARY_SCHEMA,
        "scope": "suite",
        "derivation": "contract-scenario-equivalent",
        "suiteRuntimeId": report.get("suiteRuntimeId"),
        "sourceDigest": report.get("sourceDigest"),
        "reuseCount": reuse_count,
        "coldCount": provisioning_runs,
        "totalServings": scenario_count,
        "warmShare": warm_share,
        "scenarioCount": scenario_count,
        "completedScenarios": completed,
        "provisioningRuns": provisioning_runs,
        "expensiveResourceCount": expensive_resources,
        "expensiveResourcesByAction": breakdown,
        "clientLaunches": metrics.get("clientLaunches"),
        "budget": {
            "maxProvisioningRuns": contract.get("maxProvisioningRuns"),
            "maxClientLaunches": contract.get("maxClientLaunches"),
            "minWarmReuseRate": contract.get("minWarmReuseRate"),
        },
        "reportResult": report.get("result"),
    }


def _coerce_suite_reuse_summary(candidate: Any) -> dict[str, Any]:
    """Normalize one carried observation; raise SuiteRuntimeError if invalid."""
    if not isinstance(candidate, Mapping):
        raise SuiteRuntimeError(
            "SUITE_REUSE_OBSERVATION_INVALID",
            "suite reuse observation must be an object",
        )
    artifact_kind = candidate.get("artifactKind")
    if artifact_kind == "acceptance-suite-runtime-report":
        return suite_reuse_summary(candidate)
    if candidate.get("schemaVersion") == SUITE_REUSE_SUMMARY_SCHEMA:
        if not isinstance(candidate.get("reuseCount"), int) or not isinstance(
            candidate.get("warmShare"), (int, float)
        ):
            raise SuiteRuntimeError(
                "SUITE_REUSE_OBSERVATION_INVALID",
                "prebuilt suite reuse summary lacks reuseCount/warmShare",
            )
        return dict(candidate)
    if isinstance(candidate.get("suiteRuntimeReport"), Mapping):
        return suite_reuse_summary(
            candidate["suiteRuntimeReport"],
            attachment_observation=candidate.get("attachmentObservation"),
        )
    # A bare reuse observation (per-resource attachments) is accepted as the
    # "reuse observation" data source allowed by MAT-T3.
    if "resources" in candidate:
        return suite_reuse_summary(None, attachment_observation=candidate)
    raise SuiteRuntimeError(
        "SUITE_REUSE_OBSERVATION_INVALID",
        "unrecognized suite reuse observation shape",
    )


def build_suite_reuse_section(observations: Sequence[Any]) -> dict[str, Any] | None:
    """Aggregate carried suite observations without a parallel state ledger.

    Invalid observations are retained as typed ``invalid`` entries instead of
    being silently dropped; valid summaries are deduplicated by suite runtime
    id. Returns ``None`` when no observation was supplied so existing ledgers
    stay byte-shape compatible.
    """
    if not observations:
        return None
    summaries: list[dict[str, Any]] = []
    invalid: list[dict[str, str]] = []
    seen: set[str] = set()
    for candidate in observations:
        try:
            summary = _coerce_suite_reuse_summary(candidate)
        except SuiteRuntimeError as error:
            invalid.append({"code": error.code, "detail": error.detail})
            continue
        identity = str(summary.get("suiteRuntimeId") or _canonical_digest(summary))
        if identity in seen:
            continue
        seen.add(identity)
        summaries.append(summary)

    reuse_count = sum(int(item.get("reuseCount") or 0) for item in summaries)
    cold_count = sum(int(item.get("coldCount") or 0) for item in summaries)
    total_servings = sum(int(item.get("totalServings") or 0) for item in summaries)
    warm_share = round(reuse_count / total_servings, 6) if total_servings else None
    return {
        "schemaVersion": SUITE_REUSE_SECTION_SCHEMA,
        "scope": "suite",
        "suiteCount": len(summaries),
        "reuseCount": reuse_count,
        "coldCount": cold_count,
        "warmShare": warm_share,
        "suites": summaries,
        "invalid": invalid,
    }
