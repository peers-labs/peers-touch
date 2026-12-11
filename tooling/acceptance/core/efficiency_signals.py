"""Acceptance self-evolution sensor: rank measured preparation costs.

The acceptance process is executed by an AI agent, so optimization must be
evidence-driven rather than guessed. This module turns measured timing
artifacts (the build-reuse benchmark and ad-hoc profile timings) into a ranked
list of optimization signals. Every signal carries the observed seconds and a
guard classification so the acting agent knows whether a fix is safe, needs
byte-level equivalence tests, or requires an architecture decision.

This is generic Infra: it classifies time, it never changes build identity or
product behaviour.
"""

from __future__ import annotations

from dataclasses import dataclass, asdict
from typing import Any, Mapping, Sequence

SIGNAL_SCHEMA = "acceptance-efficiency-signals/1"

# Segment knowledge used to label risk. ``guarded`` means the observation binds
# real bytes/toolchain drift and any cache/reuse change must keep the existing
# fail-closed invalidation tests green. ``safe-parallel`` means the work is
# deterministic hashing/CPU that can be parallelized without changing the
# result. ``design`` marks a trade-off that needs an explicit decision.
SEGMENT_GUARDS: dict[str, dict[str, str]] = {
    "macos_sdk_installation": {
        "risk": "guarded",
        "action": "content-addressed observation cache keyed by SDK/toolchain bytes; re-observe on drift",
        "guard": "test_native_installation_drift_invalidates_both_build_receipts",
    },
    "rust_installation": {
        "risk": "guarded",
        "action": "memoize the resolved Rust delegate within an identity generation",
        "guard": "rust toolchain drift tests",
    },
    "frontend_outputs_walk": {
        "risk": "safe-parallel",
        "action": "parallel byte hashing with an identical path->sha256 inventory",
        "guard": "OutputInventoryParallelTests + frontend tamper/drift tests",
    },
    "verified_bundle": {
        "risk": "guarded",
        "action": "reuse the verified bundle descriptor only when its bytes match",
        "guard": "macOS bundle signature/identity tests",
    },
    "cold_build": {
        "risk": "design",
        "action": "decouple embedded commit label from exact-source gate binding or reuse across content-identical commits",
        "guard": "vite embeds HEAD/branch; commit-in-key must keep exact-source rebuild",
    },
}


@dataclass(frozen=True)
class EfficiencySignal:
    id: str
    segment: str
    observedSeconds: float
    shareOfWarmFloor: float | None
    risk: str
    action: str
    guard: str
    evidence: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _positive(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
        return number if number > 0 else None
    return None


def rank_timings(
    timings: Mapping[str, Any],
    *,
    evidence: str = "profile",
    min_seconds: float = 1.0,
) -> list[EfficiencySignal]:
    """Rank positive segment timings descending by cost."""
    items: list[tuple[str, float]] = []
    for segment, value in timings.items():
        seconds = _positive(value)
        if seconds is not None and seconds >= min_seconds:
            items.append((str(segment), seconds))
    items.sort(key=lambda item: item[1], reverse=True)
    total = sum(seconds for _, seconds in items) or None

    signals: list[EfficiencySignal] = []
    for index, (segment, seconds) in enumerate(items, start=1):
        meta = SEGMENT_GUARDS.get(segment, {
            "risk": "measure-first",
            "action": "profile the segment and propose an evidence-backed optimization",
            "guard": "existing acceptance build/reuse tests",
        })
        signals.append(EfficiencySignal(
            id=f"ES-{index:02d}-{segment}",
            segment=segment,
            observedSeconds=round(seconds, 3),
            shareOfWarmFloor=round(seconds / total, 4) if total else None,
            risk=meta["risk"],
            action=meta["action"],
            guard=meta["guard"],
            evidence=evidence,
        ))
    return signals


def signals_from_benchmark(benchmark: Mapping[str, Any]) -> list[EfficiencySignal]:
    """Derive the headline cold/warm signal from a build-reuse benchmark."""
    comparison = benchmark.get("comparison")
    if not isinstance(comparison, Mapping):
        return []
    cold = _positive(comparison.get("coldA_seconds"))
    warm = _positive(comparison.get("warmB_seconds"))
    unrelated = _positive(comparison.get("unrelatedC_seconds"))
    signals: list[EfficiencySignal] = []
    evidence = ".local/reports/efficiency/desktop-build-reuse-bench.json"
    if cold and warm:
        signals.append(EfficiencySignal(
            id="ES-01-cold-warm-gap",
            segment="cold_build",
            observedSeconds=round(cold - warm, 3),
            shareOfWarmFloor=None,
            risk="design",
            action=SEGMENT_GUARDS["cold_build"]["action"],
            guard=SEGMENT_GUARDS["cold_build"]["guard"],
            evidence=evidence,
        ))
    if unrelated is not None and comparison.get("unrelatedC_reuse") == "VERIFIED_BUILD":
        signals.append(EfficiencySignal(
            id="ES-02-unrelated-change-reuse",
            segment="irrelevant-workspace-noise",
            observedSeconds=round(unrelated, 3),
            shareOfWarmFloor=None,
            risk="verified",
            action="closure-scoped identity already avoids unrelated cold builds",
            guard="test_unrelated_workspace_changes_reuse_but_closure_changes_invalidate",
            evidence=evidence,
        ))
    return signals


def build_signal_report(
    *,
    profiles: Sequence[Mapping[str, Any]] = (),
    benchmarks: Sequence[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    signals: list[EfficiencySignal] = []
    for profile in profiles:
        timings = profile.get("timings") if isinstance(profile, Mapping) else None
        source = str(profile.get("evidence", "profile")) if isinstance(profile, Mapping) else "profile"
        if isinstance(timings, Mapping):
            signals.extend(rank_timings(timings, evidence=source))
    for benchmark in benchmarks:
        signals.extend(signals_from_benchmark(benchmark))

    # De-duplicate by segment keeping the largest observation.
    best: dict[str, EfficiencySignal] = {}
    for signal in signals:
        current = best.get(signal.segment)
        if current is None or signal.observedSeconds > current.observedSeconds:
            best[signal.segment] = signal
    ranked = sorted(best.values(), key=lambda s: s.observedSeconds, reverse=True)

    return {
        "schemaVersion": SIGNAL_SCHEMA,
        "signalCount": len(ranked),
        "signals": [signal.to_dict() for signal in ranked],
    }
