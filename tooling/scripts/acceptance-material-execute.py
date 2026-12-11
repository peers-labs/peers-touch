#!/usr/bin/env python3
"""Material-driven acceptance executor CLI (dry orchestration + evidence review).

Two read-only modes are provided in this increment:

* ``--dry-run`` (default): build the material plan and orchestrate it through
  :mod:`tooling.acceptance.core.material_executor` without invoking any Gate.
  Readiness runs in synthetic mode and the runner is never called.
* ``--review-evidence PATH``: run the static evidence gap reviewer
  (:mod:`tooling.acceptance.core.evidence_gap_detector`) over a Gate outcome
  dict or an artifact directory, optionally against a technique card.

A real ``--execute`` path that shells to the legacy Gate entrypoint is
intentionally NOT implemented here; it arrives with a thin runner adapter.

Findings are data: the process exits 0 even when findings are present.  It
exits 2 only for malformed or missing inputs.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core.evidence_gap_detector import (  # noqa: E402
    EvidenceInputError,
    evaluate_evidence,
    load_evidence_bundle,
    summarize_findings,
)
from tooling.acceptance.core.material_executor import (  # noqa: E402
    execute_plan,
    report_to_json,
    summary_text,
)
from tooling.acceptance.core.material_planner import (  # noqa: E402
    DOMAIN_ORDER,
    PRIORITY_ORDER,
    MaterialPlanInputError,
    build_material_plan,
    load_gate_catalog,
)
from tooling.acceptance.core.technique_cards import build_technique_card  # noqa: E402


def _split_csv(values: list[str] | None) -> list[str]:
    result: list[str] = []
    for value in values or []:
        result.extend(part.strip() for part in value.split(",") if part.strip())
    return result


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Dry-run the material acceptance executor or review evidence statically.",
    )
    parser.add_argument("--root", default=str(REPO_ROOT), help="Repository root (default: inferred).")
    parser.add_argument("--domain", action="append", help="Filter by domain; repeat or comma-separate.")
    parser.add_argument("--priority", action="append", help="Filter by priority (P0..P3).")
    parser.add_argument("--no-graph", action="store_true", help="Do not load the product-atlas graph.")
    parser.add_argument("--out", help="Write the JSON report to this path instead of stdout.")
    parser.add_argument("--summary", action="store_true", help="Print a compact summary instead of full JSON.")

    parser.add_argument(
        "--review-evidence",
        metavar="PATH",
        help="Review a Gate outcome JSON or artifact directory with the gap detector only.",
    )
    parser.add_argument("--card-file", help="JSON file containing the declared technique card for review.")
    parser.add_argument(
        "--technique-class",
        help="Canonical technique class id whose card is used for the review (e.g. desktop-message-send).",
    )
    parser.add_argument("--plan-file", help="Existing material plan JSON used to resolve a card.")
    parser.add_argument("--requirement-id", help="Resolve the card for this requirement id from the plan.")
    parser.add_argument("--gate-id", help="Resolve the card for the first planned item containing this gate.")
    parser.add_argument("--source-commit", help="Candidate source commit for stale-evidence comparison.")
    parser.add_argument("--source-digest", help="Candidate source digest for stale-evidence comparison.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        default=True,
        help="Orchestrate the plan without invoking gates (default; retained for explicitness).",
    )
    return parser


def _resolve_card(args: argparse.Namespace, plan: dict | None) -> dict | None:
    if args.card_file:
        path = Path(args.card_file)
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise MaterialPlanInputError("CARD_FILE_INVALID", f"cannot read card file {path}: {error}") from error
        if not isinstance(payload, dict):
            raise MaterialPlanInputError("CARD_FILE_INVALID", "technique card file must contain a JSON object")
        return payload
    if args.technique_class:
        try:
            return build_technique_card(args.technique_class)
        except KeyError as error:
            raise MaterialPlanInputError(
                "TECHNIQUE_CLASS_UNKNOWN", f"unknown technique class: {args.technique_class}"
            ) from error
    if args.plan_file:
        try:
            payload = json.loads(Path(args.plan_file).read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise MaterialPlanInputError("PLAN_FILE_INVALID", f"cannot read plan file: {error}") from error
        plan = payload
    if plan is not None and (args.requirement_id or args.gate_id):
        for item in plan.get("items", []) or []:
            if not isinstance(item, dict):
                continue
            if args.requirement_id and item.get("requirementId") == args.requirement_id:
                card = item.get("techniqueCard")
                return card if isinstance(card, dict) else None
            if args.gate_id and args.gate_id in (item.get("gateIds") or []):
                card = item.get("techniqueCard")
                return card if isinstance(card, dict) else None
    return None


def _run_dry_run(args: argparse.Namespace) -> int:
    domains = _split_csv(args.domain)
    priorities = [value.upper() for value in _split_csv(args.priority)]
    unknown_domains = [value for value in domains if value.lower() not in DOMAIN_ORDER]
    if unknown_domains:
        print(f"unknown domain(s): {', '.join(unknown_domains)}", file=sys.stderr)
        return 2
    unknown_priorities = [value for value in priorities if value not in PRIORITY_ORDER]
    if unknown_priorities:
        print(f"unknown priority(ies): {', '.join(unknown_priorities)}", file=sys.stderr)
        return 2

    try:
        plan = build_material_plan(
            args.root,
            domains=domains or None,
            priority=priorities or None,
            load_graph=not args.no_graph,
        )
        try:
            gate_catalog = load_gate_catalog(args.root)
        except MaterialPlanInputError:
            gate_catalog = None
        report = execute_plan(
            plan,
            root=args.root,
            execute=False,
            gate_catalog=gate_catalog,
        )
    except MaterialPlanInputError as error:
        print(f"material-execute input error [{error.code}]: {error}", file=sys.stderr)
        return 2
    except Exception as error:  # noqa: BLE001 - CLI boundary
        print(f"material-execute failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 2

    payload = report_to_json(report)
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")
    if args.summary:
        print(summary_text(report), end="")
    elif not args.out:
        print(payload, end="")
    return 0


def _run_review(args: argparse.Namespace) -> int:
    evidence_path = Path(args.review_evidence)
    if not evidence_path.exists():
        print(f"evidence path not found: {evidence_path}", file=sys.stderr)
        return 2

    plan = None
    if args.plan_file:
        try:
            plan = json.loads(Path(args.plan_file).read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            print(f"cannot read plan file: {error}", file=sys.stderr)
            return 2
    elif args.requirement_id or args.gate_id:
        try:
            plan = build_material_plan(args.root, load_graph=not args.no_graph)
        except MaterialPlanInputError as error:
            print(f"material plan input error [{error.code}]: {error}", file=sys.stderr)
            return 2

    try:
        card = _resolve_card(args, plan)
        source_identity: dict[str, str] = {}
        if args.source_commit:
            source_identity["commit"] = args.source_commit
        if args.source_digest:
            source_identity["digest"] = args.source_digest
        if evidence_path.is_dir():
            bundle = load_evidence_bundle(evidence_path)
            findings = evaluate_evidence(bundle, card, source_identity or None)
        else:
            findings = evaluate_evidence(evidence_path, card, source_identity or None)
    except EvidenceInputError as error:
        print(f"evidence review input error [{error.code}]: {error}", file=sys.stderr)
        return 2
    except MaterialPlanInputError as error:
        print(f"evidence review input error [{error.code}]: {error}", file=sys.stderr)
        return 2
    except Exception as error:  # noqa: BLE001 - CLI boundary
        print(f"evidence review failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 2

    summary = summarize_findings(findings)
    report = {
        "mode": "EVIDENCE_REVIEW",
        "evidencePath": str(evidence_path),
        "cardResolved": card is not None,
        "sourceIdentity": source_identity or None,
        "summary": summary,
        "findings": findings,
    }
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")
    if args.summary:
        print("Material Evidence Review")
        print(
            "findings: total={total} hard={hard} soft={soft} invalidatesProven={invalidates}".format(
                **summary, invalidates=summary["formalProvenInvalidated"]
            )
        )
        if summary["byCode"]:
            print("byCode: " + json.dumps(summary["byCode"], ensure_ascii=False, sort_keys=True))
        for item in findings:
            print(f"  [{item['severity']}] {item['code']}: {item['message']}")
    elif not args.out:
        print(payload, end="")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.review_evidence:
        return _run_review(args)
    return _run_dry_run(args)


if __name__ == "__main__":
    raise SystemExit(main())
