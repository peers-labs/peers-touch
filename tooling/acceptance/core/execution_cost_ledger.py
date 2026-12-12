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

import math
from datetime import datetime
from typing import Any, Mapping, Sequence

LEDGER_SCHEMA = "execution-cost-ledger/1"

CATEGORY_PREPARATION = "preparation"
CATEGORY_PRODUCT = "product"
CATEGORY_LIFECYCLE = "lifecycle"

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


def build_cost_ledger(results: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Aggregate per-gate stage costs from executor result rows."""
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

    return {
        "schemaVersion": LEDGER_SCHEMA,
        "gateCount": len(by_gate),
        "gatesWithWallTime": gates_with_wall,
        "totals": totals,
        "preparationShare": preparation_share,
        "segments": segments_out,
    }
