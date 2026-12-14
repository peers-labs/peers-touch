#!/usr/bin/env python3
"""Material identity ingress gate CLI.

Enforces that every requirement in the canonical ledger confirms its
materials (mapped/partial with resolving links, or explicitly acknowledged
unmapped gaps in the ratchet baseline).

Examples:
  python3 tooling/scripts/material-id-gate.py
  python3 tooling/scripts/material-id-gate.py --update-baseline
  python3 tooling/scripts/material-id-gate.py --json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core.material_id_gate import (  # noqa: E402
    BASELINE_NAME,
    build_baseline,
    evaluate_material_ids,
    load_requirements,
)

DEFAULT_REQUIREMENTS = REPO_ROOT / "tooling" / "acceptance" / "requirements"
DEFAULT_GRAPH = (
    REPO_ROOT
    / "apps"
    / "official-site"
    / "src"
    / "data"
    / "product-atlas-graph.zh.json"
)
DEFAULT_BASELINE = DEFAULT_REQUIREMENTS / BASELINE_NAME


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--requirements-dir", type=Path, default=DEFAULT_REQUIREMENTS)
    parser.add_argument("--graph", type=Path, default=DEFAULT_GRAPH)
    parser.add_argument("--baseline", type=Path, default=DEFAULT_BASELINE)
    parser.add_argument(
        "--update-baseline",
        action="store_true",
        help="regenerate the acknowledged-unmapped ratchet baseline from the ledger",
    )
    parser.add_argument("--json", action="store_true", help="emit the full report as JSON")
    args = parser.parse_args(argv)

    if args.update_baseline:
        requirements = load_requirements(args.requirements_dir)
        baseline = build_baseline(requirements)
        args.baseline.write_text(
            json.dumps(baseline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        print(
            f"wrote {args.baseline}: {len(baseline['knownRequirementIds'])} known, "
            f"{len(baseline['acknowledgedUnmappedIds'])} acknowledged-unmapped"
        )
        return 0

    report = evaluate_material_ids(
        args.requirements_dir,
        graph_path=args.graph,
        baseline_path=args.baseline,
    )
    if args.json:
        print(json.dumps(report.to_dict(), ensure_ascii=False, indent=2))
    else:
        print(
            f"material-id-gate: {report.total_requirements} requirements, "
            f"{len(report.blockers)} blockers"
        )
        for finding in report.findings:
            print(f"  [{finding.severity}] {finding.code} {finding.requirement_id or '-'}: {finding.message}")
        print("RESULT: PASS" if report.ok else "RESULT: FAIL")
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
