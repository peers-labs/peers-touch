#!/usr/bin/env python3
"""Emit ranked acceptance efficiency signals from measured evidence.

Self-evolution sensor for the AI-executed acceptance process. Reads one or more
benchmark/profile JSON files and prints a ranked optimization backlog with the
observed seconds and guard classification. It never changes build identity.

Examples:
  python3 tooling/scripts/acceptance-efficiency-signals.py \
    --benchmark .local/reports/efficiency/desktop-build-reuse-bench.json \
    --profile .local/reports/efficiency/warm-profile.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core.efficiency_signals import build_signal_report  # noqa: E402


def load(path: str) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--benchmark", action="append", default=[])
    parser.add_argument("--profile", action="append", default=[])
    parser.add_argument("--json", action="store_true", help="emit JSON report")
    args = parser.parse_args(argv)

    benchmarks = [load(path) for path in args.benchmark]
    profiles = []
    for path in args.profile:
        document = load(path)
        timings = document.get("timings", document) if isinstance(document, dict) else document
        profiles.append({"timings": timings, "evidence": path})

    report = build_signal_report(profiles=profiles, benchmarks=benchmarks)
    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(f"# Acceptance efficiency signals ({report['signalCount']})")
        for signal in report["signals"]:
            share = f" ({signal['shareOfWarmFloor'] * 100:.0f}% floor)" if signal["shareOfWarmFloor"] is not None else ""
            print(
                f"- [{signal['risk']}] {signal['segment']}: "
                f"{signal['observedSeconds']}s{share} -> {signal['action']}"
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
