#!/usr/bin/env python3
"""Material-driven acceptance executor CLI (dry run, real Gate adapter, review).

Three modes are provided:

* ``--dry-run`` (default): build the material plan and orchestrate it through
  :mod:`tooling.acceptance.core.material_executor` without invoking any Gate.
  Readiness runs in synthetic mode and the runner is never called.
* ``--execute --confirm``: build the real
  :class:`tooling.acceptance.core.material_gate_runner.SubprocessGateRunner`
  adapter, which shells out to the legacy ``acceptance-run.py`` Gate owner in
  development policy and normalizes its artifacts.  ``--confirm`` is required
  because this builds/runs native gates; the command prints a warning first.
  ``--gate`` restricts the run to explicit Gate ids (e.g. one Chat pilot gate).
* ``--review-evidence PATH``: run the static evidence gap reviewer
  (:mod:`tooling.acceptance.core.evidence_gap_detector`) over a Gate outcome
  dict or an artifact directory, optionally against a technique card.

Findings are data: the process exits 0 even when gates fail or findings are
present (the orchestration itself ran and produced evidence).  It exits 2 only
for usage/configuration errors.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Sequence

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
from tooling.acceptance.core.material_gate_runner import (  # noqa: E402
    MaterialGateRunnerConfigError,
    SubprocessGateRunner,
    default_artifact_root,
    make_readiness_runner,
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

    # Real execution path -------------------------------------------------
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Invoke the legacy acceptance-run.py Gate owner through the subprocess adapter.",
    )
    parser.add_argument(
        "--confirm",
        "--yes",
        dest="confirm",
        action="store_true",
        help="Required with --execute to acknowledge native Gate build/run side effects.",
    )
    parser.add_argument(
        "--gate",
        action="append",
        default=[],
        help="Restrict execution to one Gate id; repeat or comma-separate (single Chat pilot).",
    )
    parser.add_argument("--work-item", default="material-atlas", help="Development work item id for legacy artifacts.")
    parser.add_argument(
        "--runtime-cell",
        default="desktop-macos-native",
        help="Legacy runtime cell passed to acceptance-run.py.",
    )
    parser.add_argument("--python", default=None, help="Interpreter for the Gate owner (default: PT_ACCEPTANCE_PYTHON then py3.13).")
    parser.add_argument("--timeout-seconds", type=int, default=None, help="Per-Gate subprocess budget override.")
    parser.add_argument("--artifact-root", default=None, help="Override the legacy development artifacts root.")
    parser.add_argument("--log-dir", default=None, help="Directory for adapter stdout/stderr capture logs.")
    parser.add_argument(
        "--no-evidence-review",
        action="store_true",
        help="Skip static evidence gap review of each produced artifact bundle.",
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


def _validated_scope(args: argparse.Namespace) -> tuple[list[str], list[str]] | None:
    """Return normalized domain/priority filters or ``None`` after reporting."""
    domains = _split_csv(args.domain)
    priorities = [value.upper() for value in _split_csv(args.priority)]
    unknown_domains = [value for value in domains if value.lower() not in DOMAIN_ORDER]
    if unknown_domains:
        print(f"unknown domain(s): {', '.join(unknown_domains)}", file=sys.stderr)
        return None
    unknown_priorities = [value for value in priorities if value not in PRIORITY_ORDER]
    if unknown_priorities:
        print(f"unknown priority(ies): {', '.join(unknown_priorities)}", file=sys.stderr)
        return None
    return domains, priorities


def _run_dry_run(args: argparse.Namespace) -> int:
    scope = _validated_scope(args)
    if scope is None:
        return 2
    domains, priorities = scope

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
        allowed_gates = _selected_gates(args)
        if allowed_gates:
            if gate_catalog is not None:
                unknown = [gate_id for gate_id in allowed_gates if gate_id not in gate_catalog]
                if unknown:
                    print(f"unknown gate id(s) for catalog: {', '.join(unknown)}", file=sys.stderr)
                    return 2
            plan = _filter_plan_to_gates(plan, allowed_gates)
            if not plan.get("items"):
                print(
                    "no planned material items reference gate(s): " + ", ".join(allowed_gates),
                    file=sys.stderr,
                )
                return 2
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


def _selected_gates(args: argparse.Namespace) -> list[str]:
    return _split_csv(getattr(args, "gate", None))


def _filter_plan_to_gates(plan: dict, allowed_gates: Sequence[str]) -> dict:
    """Restrict plan items/gate ids to an explicit Gate selection."""
    allowed = set(allowed_gates)
    items: list[dict] = []
    for item in plan.get("items", []) or []:
        if not isinstance(item, dict):
            continue
        gate_ids = [gate_id for gate_id in item.get("gateIds", []) if gate_id in allowed]
        if not gate_ids:
            continue
        filtered_item = dict(item)
        filtered_item["gateIds"] = gate_ids
        items.append(filtered_item)
    filtered = dict(plan)
    filtered["items"] = items
    filtered["gateFilter"] = sorted(allowed)
    return filtered


def _gate_card_index(plan: dict) -> dict[str, dict]:
    cards: dict[str, dict] = {}
    for item in plan.get("items", []) or []:
        if not isinstance(item, dict):
            continue
        card = item.get("techniqueCard")
        if not isinstance(card, dict):
            continue
        for gate_id in item.get("gateIds", []) or []:
            cards.setdefault(str(gate_id), card)
    return cards


def build_execution_binding(args: argparse.Namespace, root: Path, gate_catalog: dict) -> tuple[Any, Any]:
    """Construct the real subprocess runner + production readiness binding."""
    if args.log_dir:
        log_dir: Path | None = Path(args.log_dir)
    else:
        # Supplementary adapter captures live beside the legacy artifacts,
        # outside the repository, under the same work-item workflow directory.
        log_dir = default_artifact_root(root, args.work_item).parent / "material-runner-logs"
    runner = SubprocessGateRunner(
        root=root,
        python_executable=args.python,
        work_item=args.work_item,
        runtime_cell=args.runtime_cell,
        execution_policy="development",
        timeout_seconds=args.timeout_seconds or None,
        artifact_root=args.artifact_root,
        log_dir=log_dir,
        gate_catalog=gate_catalog,
    )
    readiness_runner = make_readiness_runner(root=root)
    return runner, readiness_runner


def _attach_evidence_reviews(report: dict, plan: dict, runner: Any, args: argparse.Namespace) -> None:
    """Run the static gap detector over each produced Gate artifact bundle."""
    if getattr(args, "no_evidence_review", False):
        return
    outcomes = getattr(runner, "outcomes", None) or {}
    artifact_dirs = getattr(runner, "artifact_dirs", None) or {}
    cards = _gate_card_index(plan)
    reviews: list[dict] = []
    for gate_id, outcome in outcomes.items():
        artifact_dir = artifact_dirs.get(gate_id) or outcome.get("artifactDir")
        if not artifact_dir or not Path(artifact_dir).is_dir():
            reviews.append({
                "gateId": gate_id,
                "artifactDir": artifact_dir,
                "available": False,
                "findings": [],
                "summary": {"total": 0, "hard": 0, "soft": 0},
            })
            continue
        try:
            bundle = load_evidence_bundle(artifact_dir)
            source_identity = None
            if outcome.get("sourceCommit"):
                source_identity = {"commit": outcome["sourceCommit"]}
            findings = evaluate_evidence(bundle, cards.get(gate_id), source_identity)
        except EvidenceInputError as error:
            reviews.append({
                "gateId": gate_id,
                "artifactDir": artifact_dir,
                "available": True,
                "reviewError": f"[{error.code}] {error}",
                "findings": [],
                "summary": {"total": 0, "hard": 0, "soft": 0},
            })
            continue
        reviews.append({
            "gateId": gate_id,
            "artifactDir": artifact_dir,
            "available": True,
            "summary": summarize_findings(findings),
            "findings": findings,
        })
    report["evidenceReviews"] = reviews


def _write_report(args: argparse.Namespace, report: dict) -> None:
    payload = report_to_json(report)
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")
    if args.summary:
        print(summary_text(report), end="")
        reviews = report.get("evidenceReviews") or []
        if reviews:
            hard = sum(int(item.get("summary", {}).get("hard", 0)) for item in reviews)
            print(f"evidence reviews: {len(reviews)} bundle(s), hard findings={hard}")
    elif not args.out:
        print(payload, end="")


def _run_execute(
    args: argparse.Namespace,
    *,
    runner: Any | None = None,
    readiness_runner: Any | None = None,
) -> int:
    if not getattr(args, "confirm", False):
        print(
            "refusing to execute: --execute requires --confirm because the real Gate "
            "owner builds and runs native desktop gates, provisions runtimes and may "
            "consume Station/device resources. Re-run with --execute --confirm.",
            file=sys.stderr,
        )
        return 2

    scope = _validated_scope(args)
    if scope is None:
        return 2
    domains, priorities = scope
    allowed_gates = _selected_gates(args)

    try:
        root = Path(args.root)
        plan = build_material_plan(
            root,
            domains=domains or None,
            priority=priorities or None,
            load_graph=not args.no_graph,
        )
        try:
            gate_catalog = load_gate_catalog(root)
        except MaterialPlanInputError:
            gate_catalog = {}
        if allowed_gates:
            unknown = [gate_id for gate_id in allowed_gates if gate_id not in gate_catalog]
            if unknown:
                print(
                    f"unknown gate id(s) for catalog: {', '.join(unknown)}",
                    file=sys.stderr,
                )
                return 2
            plan = _filter_plan_to_gates(plan, allowed_gates)
            if not plan.get("items"):
                print(
                    "no planned material items reference gate(s): "
                    + ", ".join(allowed_gates),
                    file=sys.stderr,
                )
                return 2

        if runner is None:
            runner, readiness_runner = build_execution_binding(args, root, gate_catalog)
        if readiness_runner is None:
            readiness_runner = make_readiness_runner(root=root)

        print(
            "WARNING: real Gate execution enabled. The material orchestrator will shell "
            "out to tooling/scripts/acceptance-run.py (development policy); this can "
            "build native binaries, launch GUI clients and provision Stations. "
            f"gates={allowed_gates or 'all-planned'} workItem={args.work_item} "
            f"cell={args.runtime_cell} python={getattr(runner, 'python_executable', args.python or 'auto')}",
            file=sys.stderr,
        )
        report = execute_plan(
            plan,
            root=root,
            runner=runner,
            readiness_runner=readiness_runner,
            execute=True,
            gate_catalog=gate_catalog or None,
        )
        _attach_evidence_reviews(report, plan, runner, args)
    except MaterialPlanInputError as error:
        print(f"material-execute input error [{error.code}]: {error}", file=sys.stderr)
        return 2
    except MaterialGateRunnerConfigError as error:
        print(f"material-gate-runner configuration error [{error.code}]: {error}", file=sys.stderr)
        return 2
    except Exception as error:  # noqa: BLE001 - CLI boundary
        print(f"material-execute failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 2

    _write_report(args, report)
    # Orchestration ran to completion: Gate failures and evidence findings are
    # evidence, not CLI usage errors.  Exit 2 is reserved for config/usage.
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


def main(
    argv: list[str] | None = None,
    *,
    runner: Any | None = None,
    readiness_runner: Any | None = None,
) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.review_evidence:
        return _run_review(args)
    if getattr(args, "execute", False):
        return _run_execute(
            args, runner=runner, readiness_runner=readiness_runner
        )
    return _run_dry_run(args)


if __name__ == "__main__":
    raise SystemExit(main())
