#!/usr/bin/env python3
"""Read-only material acceptance planner CLI.

Builds the deterministic material-driven acceptance plan from the requirement
ledger, gates catalog and (optionally) the product-atlas graph, then prints it
as JSON or a compact summary.

This command never executes Gates, builds anything or mutates inputs.  Gaps are
data, so the process exits 0 even when the plan contains backlog items; it exits
non-zero only for malformed/missing inputs or invalid filter arguments.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core.material_planner import (  # noqa: E402
    DOMAIN_ORDER,
    PRIORITY_ORDER,
    MaterialPlanInputError,
    build_material_plan,
    plan_to_json,
    summary_text,
)


def _split_csv(values: list[str] | None) -> list[str]:
    result: list[str] = []
    for value in values or []:
        result.extend(part.strip() for part in value.split(",") if part.strip())
    return result


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Build the read-only material-driven acceptance plan (no execution).",
    )
    parser.add_argument(
        "--root",
        default=str(REPO_ROOT),
        help="Repository root containing tooling/acceptance inputs (default: inferred).",
    )
    parser.add_argument(
        "--domain",
        action="append",
        help="Filter by domain (chat, agent, mobile, channel); repeat or comma-separate.",
    )
    parser.add_argument(
        "--priority",
        action="append",
        help="Filter by priority (P0..P3); repeat or comma-separate.",
    )
    parser.add_argument("--out", help="Write the plan JSON to this path instead of stdout.")
    parser.add_argument(
        "--summary",
        action="store_true",
        help="Print a compact totals/gap/class summary instead of the full JSON.",
    )
    parser.add_argument(
        "--no-graph",
        action="store_true",
        help="Do not load the optional product-atlas graph JSON.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    domains = _split_csv(args.domain)
    priorities = [value.upper() for value in _split_csv(args.priority)]
    unknown_domains = [value for value in domains if value.lower() not in DOMAIN_ORDER]
    if unknown_domains:
        parser.error(
            f"unknown domain(s): {', '.join(unknown_domains)}; "
            f"expected one of {', '.join(DOMAIN_ORDER)}"
        )
    unknown_priorities = [value for value in priorities if value not in PRIORITY_ORDER]
    if unknown_priorities:
        parser.error(
            f"unknown priority(ies): {', '.join(unknown_priorities)}; "
            f"expected one of {', '.join(PRIORITY_ORDER)}"
        )

    try:
        plan = build_material_plan(
            args.root,
            domains=domains or None,
            priority=priorities or None,
            load_graph=not args.no_graph,
        )
    except MaterialPlanInputError as error:
        print(
            f"material-plan input error [{error.code}]: {error}",
            file=sys.stderr,
        )
        return 2
    except Exception as error:  # noqa: BLE001 - CLI boundary: report malformed input
        print(f"material-plan failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 2

    payload = plan_to_json(plan)
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")
    if args.summary:
        print(summary_text(plan), end="")
    elif not args.out:
        print(payload, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
