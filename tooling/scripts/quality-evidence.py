#!/usr/bin/env python3
"""Aggregate Peers-Touch review, knowledge, and acceptance evidence."""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core.errors import EvidenceManifestInvalid
from tooling.acceptance.core.execution_graph import validate_judgment
from tooling.scripts.review.code_structure_decision import (
    collect_latest_decision,
)


REVIEW_PROFILE_RE = re.compile(r"^\[([A-Za-z0-9_-]+)\]$")
KNOWLEDGE_MATCH_RE = re.compile(r"^- (?P<file>docs/knowledge/\S+) owns (?P<owns>.+?) and matches (?P<changed>.+)$")


def _is_ci() -> bool:
    value = os.environ.get("CI", "").strip().lower()
    return value not in {"", "0", "false", "no"}


COMMITTED_EVIDENCE_DIR = REPO_ROOT / "tooling" / "acceptance" / "evidence"
ATTESTATION_KIND = "acceptance-evidence-attestation"


def load_committed_evidence(head_commit: str, base_commit: str) -> dict[str, dict[str, Any]]:
    if not COMMITTED_EVIDENCE_DIR.is_dir():
        return {}
    range_commits = set()
    try:
        rev_list = subprocess.run(
            ["git", "rev-list", f"{base_commit}..{head_commit}"],
            cwd=REPO_ROOT,
            check=True,
            capture_output=True,
            text=True,
        )
        range_commits = {line.strip() for line in rev_list.stdout.splitlines() if line.strip()}
    except subprocess.CalledProcessError:
        pass

    proven: dict[str, dict[str, Any]] = {}
    for path in sorted(COMMITTED_EVIDENCE_DIR.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if data.get("artifactKind") != ATTESTATION_KIND:
            continue
        attested_commit = str(data.get("commit", ""))
        if not attested_commit:
            continue
        if attested_commit not in range_commits:
            is_ancestor = subprocess.run(
                ["git", "merge-base", "--is-ancestor", attested_commit, head_commit],
                cwd=REPO_ROOT,
                capture_output=True,
            ).returncode == 0
            if not is_ancestor:
                continue
        for gate_id, att in data.get("gates", {}).items():
            if att.get("manifestSha256") and att.get("runId"):
                proven[gate_id] = att
    return proven


def load(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def run_command(command: list[str], cwd: Path) -> dict[str, Any]:
    invocation = list(command)
    if os.name == "nt" and invocation[0].endswith(".sh"):
        bash = shutil.which("bash")
        if not bash:
            candidate = Path("C:/Program Files/Git/bin/bash.exe")
            bash = str(candidate) if candidate.is_file() else ""
        if not bash:
            return {
                "command": " ".join(command),
                "exit_code": 127,
                "stdout": "",
                "stderr": "Git Bash is required for the remaining review scripts",
                "ok": False,
            }
        invocation.insert(0, bash)
    completed = subprocess.run(
        invocation,
        cwd=cwd,
        text=True,
        capture_output=True,
    )
    return {
        "command": " ".join(command),
        "exit_code": completed.returncode,
        "stdout": completed.stdout,
        "stderr": completed.stderr,
        "ok": completed.returncode == 0,
    }


def collect_changed_paths(repo_root: Path, diff_range: str) -> list[str]:
    tracked = subprocess.run(
        ["git", "diff", "--name-only", diff_range, "--"],
        cwd=repo_root,
        check=True,
        text=True,
        capture_output=True,
    )
    outputs = [tracked.stdout]
    if diff_range == "HEAD":
        untracked = subprocess.run(
            ["git", "ls-files", "--others", "--exclude-standard"],
            cwd=repo_root,
            check=True,
            text=True,
            capture_output=True,
        )
        outputs.append(untracked.stdout)
    paths = {
        line.strip()
        for line in "\n".join(outputs).splitlines()
        if line.strip()
    }
    return sorted(paths)


def parse_review_profiles(output: str) -> list[str]:
    profiles: list[str] = []
    for line in output.splitlines():
        match = REVIEW_PROFILE_RE.match(line.strip())
        if match:
            profiles.append(match.group(1))
    return sorted(set(profiles))


def parse_knowledge_matches(output: str) -> list[dict[str, str]]:
    matches: list[dict[str, str]] = []
    for line in output.splitlines():
        match = KNOWLEDGE_MATCH_RE.match(line.strip())
        if not match:
            continue
        matches.append(match.groupdict())
    return matches


def run_acceptance_plan(repo_root: Path, root: Path, diff_range: str, changed_paths: list[str]) -> tuple[dict[str, Any], dict[str, Any]]:
    with tempfile.TemporaryDirectory(prefix="pt-acceptance-plan-") as temporary:
        plan_path = Path(temporary) / "projection.json"
        command = [
            "python3",
            "tooling/scripts/acceptance-plan.py",
            "--root",
            str(root),
            "--range",
            diff_range,
            "--output",
            str(plan_path),
        ]
        for path in changed_paths:
            command.extend(["--changed-file", path])
        result = run_command(command, repo_root)
        plan = load(plan_path) if result["ok"] else {}
    return result, plan


def load_capabilities(root: Path) -> list[dict[str, Any]]:
    capabilities: list[dict[str, Any]] = []
    for path in sorted((root / "capabilities").glob("*.yaml")):
        capabilities.extend(load(path).get("capabilities", []))
    return capabilities


def selected_capability_evidence(root: Path, impacted_features: list[str]) -> dict[str, Any]:
    impacted = set(impacted_features)
    selected: list[dict[str, Any]] = []
    proven_scope: list[str] = []
    unproven_scope: list[str] = []
    blocking_unproven_scope: list[str] = []
    informational_unproven_scope: list[str] = []

    for capability in load_capabilities(root):
        features = set(capability.get("features", []))
        if not features & impacted:
            continue
        evidence = capability.get("evidence", {})
        direction = str(capability.get("direction") or "")
        capability_unproven_scope = evidence.get("unproven_scope", [])
        selected.append(
            {
                "id": capability.get("id", ""),
                "domain": capability.get("domain", ""),
                "direction": direction,
                "features": sorted(features & impacted),
                "proven_by": evidence.get("proven_by", []),
                "proven_scope": evidence.get("proven_scope", []),
                "unproven_scope": capability_unproven_scope,
            }
        )
        proven_scope.extend(evidence.get("proven_scope", []))
        unproven_scope.extend(capability_unproven_scope)
        if direction == "product_domain_validates_acceptance":
            informational_unproven_scope.extend(capability_unproven_scope)
        else:
            blocking_unproven_scope.extend(capability_unproven_scope)

    return {
        "selected_capabilities": selected,
        "proven_scope": sorted(set(proven_scope)),
        "unproven_scope": sorted(set(unproven_scope)),
        "blocking_unproven_scope": sorted(set(blocking_unproven_scope)),
        "informational_unproven_scope": sorted(
            set(informational_unproven_scope)
        ),
    }


def gate_invocation(gate: dict[str, Any]) -> str:
    if "judgment" in gate:
        validate_judgment(str(gate.get("id", "<unknown>")), gate)
        return "prerequisite judgment: " + ", ".join(gate["dependsOn"])
    command = gate.get("command")
    argv = gate.get("argv")
    if isinstance(command, str) and command.strip() and argv is None:
        return command
    if (
        command is None
        and isinstance(argv, list)
        and argv
        and all(isinstance(argument, str) and argument for argument in argv)
    ):
        return shlex.join(argv)
    gate_id = gate.get("id", "<unknown>")
    raise ValueError(
        f"selected Gate {gate_id!r} must contain exactly one valid command or argv"
    )


def classify_gates(gates: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    buckets = {
        "ci_gates": [],
        "local_evidence_gates": [],
        "environment_evidence_gates": [],
        "nightly_or_release_gates": [],
    }
    for gate in gates:
        tier = gate.get("tier", "local-evidence")
        summary = {
            "id": gate.get("id", ""),
            "tier": tier,
            "environment": gate.get("environment", "local"),
            "provisioner": gate.get("provisioner", ""),
            "command": gate_invocation(gate),
            "required_by": gate.get("required_by", []),
        }
        if tier in {"ci-structure", "ci-cheap"}:
            buckets["ci_gates"].append(summary)
        elif tier == "local-evidence":
            buckets["local_evidence_gates"].append(summary)
        elif tier == "env-evidence":
            buckets["environment_evidence_gates"].append(summary)
        else:
            buckets["nightly_or_release_gates"].append(summary)
    return buckets


def gate_result_is_proven(
    gate: dict[str, Any],
    result: dict[str, Any],
    head_commit: str,
) -> bool:
    if not (
        result.get("status") == "passed"
        and result.get("completionStatus") == "DONE"
        and result.get("proofStatus") == "PROVEN"
        and result.get("timedOut") is not True
    ):
        return False
    traceability = result.get("traceability")
    if not isinstance(traceability, dict) or traceability.get("status") != "complete":
        return False
    if gate.get("tier") == "env-evidence":
        if (
            result.get("sourceArtifactKind")
            != "acceptance-gate-evidence-report"
            or result.get("evidenceGateId") != gate.get("id")
            or not isinstance(result.get("sourceArtifact"), dict)
        ):
            return False
    if not gate.get("provisioner"):
        return True
    manifest = result.get("manifest")
    if not isinstance(manifest, dict) or manifest.get("state") != "FIXTURE_READY":
        return False
    source = manifest.get("source")
    return (
        isinstance(source, dict)
        and source.get("commit") == head_commit
        and source.get("workspaceDigest") == "clean"
    )


def evidence_gaps(
    evidence: dict[str, Any],
    *,
    ci_mode: bool = False,
    committed_evidence: dict[str, dict[str, Any]] | None = None,
) -> dict[str, list[dict[str, str]]]:
    blocking: list[dict[str, str]] = []
    review: list[dict[str, str]] = []
    deferred: list[dict[str, str]] = []
    proven_by_attestation: list[str] = []
    committed = committed_evidence or {}
    if not evidence["route"]["ok"]:
        blocking.append(
            {
                "kind": "review-routing",
                "impact": "Review profiles could not be established.",
                "next_evidence": "Fix route-change.sh input/range failure and rerun quality evidence.",
            }
        )
    if not evidence["knowledge"]["ok"]:
        blocking.append(
            {
                "kind": "knowledge",
                "impact": "Operational knowledge matching or freshness validation failed.",
                "next_evidence": "Fix knowledge frontmatter/path issues or update the relevant docs/knowledge entry.",
            }
        )
    code_structure = evidence.get(
        "code_structure",
        {"required": False, "status": "NOT_REQUIRED"},
    )
    if code_structure["required"]:
        status = code_structure["status"]
        if status in {"MISSING", "STALE", "INVALID"}:
            entry = {
                "kind": "code-structure-decision",
                "impact": (
                    "The authored-source review has no valid source-bound "
                    f"decision ({status.lower()})."
                ),
                "next_evidence": (
                    "Run pt-code-structure-review, record its decision, and "
                    "rerun quality evidence."
                ),
            }
            (review if ci_mode and status == "MISSING" else blocking).append(
                entry
            )
        elif status == "REFACTOR_REQUIRED":
            blocking.append(
                {
                    "kind": "code-structure-refactor",
                    "impact": (
                        "The source-bound code-structure decision contains "
                        "blocking findings."
                    ),
                    "next_evidence": (
                        "Resolve every blocking primary rule and record a "
                        "fresh decision."
                    ),
                }
            )
    if not evidence["acceptance"]["plan_ok"]:
        blocking.append(
            {
                "kind": "acceptance-plan",
                "impact": "Product acceptance impact could not be planned.",
                "next_evidence": "Fix acceptance registry/gate references and rerun the plan.",
            }
        )

    for index, scope in enumerate(
        evidence["acceptance"]["blocking_unproven_scope"],
        start=1,
    ):
        entry = {
            "kind": f"unproven-product-scope:{index}",
            "impact": scope,
            "next_evidence": "Decide in pt-github-review whether this is blocking, acceptable follow-up, or needs owner waiver.",
        }
        review.append(entry)

    results = {
        result.get("id"): result
        for result in evidence["acceptance"]["latest_run"].get("results", [])
        if isinstance(result, dict) and result.get("id")
    }
    for gate in evidence["acceptance"]["gate_buckets"]["environment_evidence_gates"]:
        result = results.get(gate["id"], {})
        if gate_result_is_proven(gate, result, evidence["head_commit"]):
            continue
        if gate["id"] in committed:
            proven_by_attestation.append(gate["id"])
            continue
        entry = {
            "kind": f"environment-gate:{gate['id']}",
            "impact": f"{gate['id']} requires {gate['environment']} and is unproven by this evidence pass.",
            "next_evidence": f"Run `python3 tooling/scripts/acceptance-run.py --gate {gate['id']}` in the required environment or record an owner-reviewed waiver.",
        }
        if ci_mode:
            deferred.append(entry)
        else:
            review.append(entry)
    for gate in evidence["acceptance"]["gate_buckets"]["nightly_or_release_gates"]:
        result = results.get(gate["id"], {})
        if gate_result_is_proven(gate, result, evidence["head_commit"]):
            continue
        deferred.append(
            {
                "kind": f"deferred-gate:{gate['id']}",
                "impact": f"{gate['id']} is tier {gate['tier']} and should not be silently treated as PR evidence.",
                "next_evidence": "Run in the scheduled/release lane or keep it as explicit deferred evidence.",
            }
        )
    return {
        "blocking": blocking,
        "review": review,
        "deferred": deferred,
        "proven_by_attestation": sorted(proven_by_attestation),
    }


def render_markdown(evidence: dict[str, Any]) -> str:
    lines = [
        "# Quality Evidence",
        "",
        f"- Range: `{evidence['range']}`",
        f"- CI mode: {evidence['ci_mode']}",
        f"- Ready for pt-github-review: {'yes' if evidence['ready_for_github_review'] else 'no'}",
        "",
        "## Changed Paths",
        "",
    ]
    lines.extend(f"- `{path}`" for path in evidence["changed_paths"])
    if not evidence["changed_paths"]:
        lines.append("- none")

    lines.extend(["", "## Review Profiles", ""])
    lines.extend(f"- `{profile}`" for profile in evidence["route"]["profiles"])
    if not evidence["route"]["profiles"]:
        lines.append("- none")

    code_structure = evidence["code_structure"]
    lines.extend(["", "## Code Structure Decision", ""])
    lines.append(f"- Required: {str(code_structure['required']).lower()}")
    lines.append(f"- Status: `{code_structure['status']}`")
    decision = code_structure.get("decision")
    if decision:
        coverage_counts: dict[str, int] = {}
        for item in decision["coverage"]:
            status = item["status"]
            coverage_counts[status] = coverage_counts.get(status, 0) + 1
        lines.append(f"- Scope ID: `{decision['target']['scopeId']}`")
        lines.append(
            "- Coverage: "
            + ", ".join(
                f"{status.lower()}={count}"
                for status, count in sorted(coverage_counts.items())
            )
        )
        lines.append(
            "- Blocking primary rules: "
            + (
                ", ".join(
                    f"`{rule_id}`"
                    for rule_id in decision["blockingRuleIds"]
                )
                or "none"
            )
        )
        lines.append(f"- Rubric hash: `{decision['rubricHash']}`")
    if code_structure.get("error"):
        lines.append(f"- Validation error: {code_structure['error']}")

    lines.extend(["", "## Matched Knowledge", ""])
    for match in evidence["knowledge"]["matches"]:
        lines.append(f"- `{match['file']}` owns `{match['owns']}` and matches `{match['changed']}`")
    if not evidence["knowledge"]["matches"]:
        lines.append("- none")

    acceptance = evidence["acceptance"]
    lines.extend(["", "## Acceptance Impact", ""])
    lines.append(f"- Plan status: {'pass' if acceptance['plan_ok'] else 'fail'}")
    lines.append(f"- Impacted features: {', '.join(f'`{item}`' for item in acceptance['impacted_features']) or 'none'}")

    gate_sections = [
        ("CI Gates", "ci_gates"),
        ("Local Evidence Gates", "local_evidence_gates"),
        ("Environment Evidence Gates", "environment_evidence_gates"),
        ("Nightly/Release Gates", "nightly_or_release_gates"),
    ]
    for title, key in gate_sections:
        lines.extend(["", f"## {title}", ""])
        for gate in acceptance["gate_buckets"][key]:
            lines.append(f"- `{gate['id']}` [{gate['tier']}/{gate['environment']}]: `{gate['command']}`")
        if not acceptance["gate_buckets"][key]:
            lines.append("- none")

    lines.extend(["", "## Product Proven Scope", ""])
    lines.extend(f"- {item}" for item in acceptance["proven_scope"])
    if not acceptance["proven_scope"]:
        lines.append("- none")

    lines.extend(["", "## Blocking Unproven Scope", ""])
    lines.extend(
        f"- {item}" for item in acceptance["blocking_unproven_scope"]
    )
    if not acceptance["blocking_unproven_scope"]:
        lines.append("- none")

    lines.extend(["", "## Informational Reverse-Validation Scope", ""])
    lines.extend(
        f"- {item}" for item in acceptance["informational_unproven_scope"]
    )
    if not acceptance["informational_unproven_scope"]:
        lines.append("- none")

    lines.extend(["", "## Blocking Evidence Gaps", ""])
    for gap in evidence["evidence_gaps"]["blocking"]:
        lines.append(f"- `{gap['kind']}`: {gap['impact']} Next evidence: {gap['next_evidence']}")
    if not evidence["evidence_gaps"]["blocking"]:
        lines.append("- none")

    lines.extend(["", "## Review Evidence Gaps", ""])
    for gap in evidence["evidence_gaps"]["review"]:
        lines.append(f"- `{gap['kind']}`: {gap['impact']} Next evidence: {gap['next_evidence']}")
    if not evidence["evidence_gaps"]["review"]:
        lines.append("- none")

    lines.extend(["", "## Deferred Evidence (informational)", ""])
    for gap in evidence["evidence_gaps"]["deferred"]:
        lines.append(f"- `{gap['kind']}`: {gap['impact']} Next evidence: {gap['next_evidence']}")
    if not evidence["evidence_gaps"]["deferred"]:
        lines.append("- none")

    proven_attest = evidence["evidence_gaps"].get("proven_by_attestation", [])
    lines.extend(["", "## Proven by Committed Attestation", ""])
    for gate_id in proven_attest:
        lines.append(f"- `{gate_id}`")
    if not proven_attest:
        lines.append("- none")

    return "\n".join(lines) + "\n"


def is_ready_for_github_review(
    route: dict[str, Any],
    knowledge: dict[str, Any],
    plan_result: dict[str, Any],
    blocking_gaps: list[dict[str, str]],
) -> bool:
    return (
        route["ok"]
        and knowledge["ok"]
        and plan_result["ok"]
        and not blocking_gaps
    )


def render_summary(
    evidence: dict[str, Any],
    json_reference: dict[str, Any],
    markdown_reference: dict[str, Any],
) -> str:
    acceptance = evidence["acceptance"]
    gaps = evidence["evidence_gaps"]
    lines = [
        "## Quality Evidence",
        "",
        f"- Range: `{evidence['range']}`",
        f"- Source commit: `{evidence['head_commit']}`",
        f"- Ready for review: {str(evidence['ready_for_github_review']).lower()}",
        f"- Changed paths: {len(evidence['changed_paths'])}",
        f"- Review profiles: {len(evidence['route']['profiles'])}",
        f"- Matched knowledge: {len(evidence['knowledge']['matches'])}",
        f"- Code structure status: `{evidence['code_structure']['status']}`",
        f"- Impacted features: {len(acceptance['impacted_features'])}",
        f"- Selected gates (not execution proof): {len(acceptance['selected_gates'])}",
        f"- Blocking gaps: {len(gaps['blocking'])}",
        f"- Review gaps: {len(gaps['review'])}",
        f"- Deferred gaps: {len(gaps['deferred'])}",
        f"- Proven scope entries: {len(acceptance['proven_scope'])}",
        f"- Blocking unproven scope entries: {len(acceptance['blocking_unproven_scope'])}",
        f"- Informational unproven scope entries: {len(acceptance['informational_unproven_scope'])}",
        "",
        "Complete, hash-verified reports are retained in the quality-evidence artifact:",
        "",
        f"- JSON: `{json.dumps(json_reference, sort_keys=True)}`",
        f"- Markdown: `{json.dumps(markdown_reference, sort_keys=True)}`",
        "",
        "This is an evidence projection, not integration approval or new product proof.",
    ]
    summary = "\n".join(lines) + "\n"
    if len(summary.encode("utf-8")) > 16 * 1024:
        raise EvidenceManifestInvalid("quality summary exceeds its 16 KiB budget")
    return summary


def read_quality_summary(
    repo_root: Path, store: Any, diff_range: str, gate_id: str,
) -> tuple[str, bool]:
    from tooling.acceptance.core.evidence_store import ArtifactRef, source_identity

    # Read latest once: both reports must belong to that same original run.
    manifest = store.latest(gate_id)
    store.verify_run_inventory(manifest)
    artifacts = manifest.get("artifacts", {})
    try:
        json_ref = ArtifactRef.from_dict(artifacts["quality-json"])
        markdown_ref = ArtifactRef.from_dict(artifacts["quality-markdown"])
    except (KeyError, TypeError, ValueError) as error:
        raise EvidenceManifestInvalid("original quality reports are unavailable") from error
    evidence = store.read_json(json_ref)
    if (
        manifest.get("source") != source_identity(repo_root)
        or evidence.get("range") != diff_range
        or evidence.get("head_commit") != manifest["source"]["commit"]
    ):
        raise EvidenceManifestInvalid("quality summary source or range is stale")
    if type(evidence.get("ready_for_github_review")) is not bool:
        raise EvidenceManifestInvalid("quality readiness is not a boolean")
    return (
        render_summary(evidence, json_ref.to_dict(), markdown_ref.to_dict()),
        evidence["ready_for_github_review"],
    )


def main() -> int:
    from tooling.acceptance.core import (
        RUN_GATE_ENV,
        ArtifactSession,
        EvidenceStore,
    )

    parser = argparse.ArgumentParser()
    parser.add_argument("--range", dest="diff_range", default="HEAD")
    parser.add_argument("--root", default="tooling/acceptance")
    parser.add_argument("--summary", action="store_true",
                        help="Read the original immutable reports without collecting new evidence")
    args = parser.parse_args()

    repo_root = REPO_ROOT
    if args.summary:
        store = EvidenceStore.from_environment(repo_root=repo_root, worktree=repo_root)
        try:
            summary, ready = read_quality_summary(
                repo_root, store, args.diff_range,
                os.environ.get(RUN_GATE_ENV) or "quality-evidence",
            )
        except EvidenceManifestInvalid as error:
            print(f"Quality Evidence summary unavailable: {error}", file=sys.stderr)
            return 1
        print(summary, end="")
        return 0 if ready else 1
    acceptance_root = repo_root / args.root
    changed_paths = collect_changed_paths(repo_root, args.diff_range)
    head_commit = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=repo_root,
        check=True,
        text=True,
        capture_output=True,
    ).stdout.strip()

    route = run_command(["tooling/scripts/review/route-change.sh", "--range", args.diff_range], repo_root)
    knowledge = run_command(["tooling/scripts/review/knowledge-match.sh", "--range", args.diff_range, "--strict"], repo_root)
    plan_result, plan = run_acceptance_plan(repo_root, Path(args.root), args.diff_range, changed_paths)
    capability_evidence = selected_capability_evidence(acceptance_root, plan.get("impacted_features", []))

    store = EvidenceStore.from_environment(
        repo_root=repo_root,
        worktree=repo_root,
    )
    profiles = parse_review_profiles(route["stdout"])
    code_structure = collect_latest_decision(
        repo_root=repo_root,
        store=store,
        diff_range=args.diff_range,
        paths=changed_paths,
    )
    try:
        latest_run = store.read_json(
            store.latest_artifact_ref("acceptance-run", "run")
        )
    except EvidenceManifestInvalid as error:
        latest_run = {
            "artifactKind": "acceptance-run",
            "completionStatus": "PARTIAL",
            "proofStatus": "UNPROVEN",
            "results": [],
            "evidenceReadError": f"{type(error).__name__}: {error}",
        }

    range_spec = args.diff_range
    if "..." in range_spec:
        base_commit = range_spec.split("...")[0]
    elif ".." in range_spec:
        base_commit = range_spec.split("..")[0]
    else:
        base_commit = range_spec
    committed_evidence = load_committed_evidence(head_commit, base_commit)

    evidence: dict[str, Any] = {
        "range": args.diff_range,
        "head_commit": head_commit,
        "ci_mode": _is_ci(),
        "committed_evidence_gate_ids": sorted(committed_evidence.keys()),
        "changed_paths": changed_paths,
        "route": {
            "ok": route["ok"],
            "profiles": profiles,
            "stdout": route["stdout"],
            "stderr": route["stderr"],
        },
        "code_structure": code_structure,
        "knowledge": {
            "ok": knowledge["ok"],
            "matches": parse_knowledge_matches(knowledge["stdout"]),
            "stdout": knowledge["stdout"],
            "stderr": knowledge["stderr"],
        },
        "acceptance": {
            "plan_ok": plan_result["ok"],
            "plan_stdout": plan_result["stdout"],
            "plan_stderr": plan_result["stderr"],
            "matched_rules": plan.get("matched_rules", []),
            "impacted_features": plan.get("impacted_features", []),
            "selected_gates": plan.get("selected_gates", []),
            "gate_buckets": classify_gates(plan.get("selected_gates", [])),
            "latest_run": latest_run,
            **capability_evidence,
        },
    }
    gap_result = evidence_gaps(
        evidence,
        ci_mode=evidence["ci_mode"],
        committed_evidence=committed_evidence,
    )
    evidence["evidence_gaps"] = gap_result
    evidence["ready_for_github_review"] = is_ready_for_github_review(
        route,
        knowledge,
        plan_result,
        gap_result["blocking"],
    )

    gate_id = os.environ.get(RUN_GATE_ENV) or "quality-evidence"
    with ArtifactSession(repo_root=repo_root, gate_id=gate_id) as session:
        json_ref = session.write_json(
            "reports/quality-evidence.json",
            evidence,
            role="quality-json",
        )
        markdown_ref = session.write_bytes(
            "reports/quality-evidence.md",
            render_markdown(evidence).encode("utf-8"),
            media_type="text/markdown",
            role="quality-markdown",
        )
        ready = evidence["ready_for_github_review"]
        session.complete(
            status="passed" if ready else "failed",
            completion_status="DONE" if ready else "PARTIAL",
            proof_status="PROVEN" if ready else "UNPROVEN",
        )

    print("Quality Evidence")
    print("================")
    print(f"range: {args.diff_range}")
    print(f"ci_mode: {evidence['ci_mode']}")
    print(f"changed_paths: {len(changed_paths)}")
    print(f"review_profiles: {', '.join(evidence['route']['profiles']) or 'none'}")
    print(f"impacted_features: {', '.join(evidence['acceptance']['impacted_features']) or 'none'}")
    print(f"blocking_gaps: {len(gap_result['blocking'])}")
    print(f"review_gaps: {len(gap_result['review'])}")
    print(f"deferred_gaps: {len(gap_result['deferred'])}")
    print(f"proven_by_attestation: {len(gap_result.get('proven_by_attestation', []))}")
    print(f"json: {json.dumps(json_ref.to_dict(), sort_keys=True)}")
    print(f"markdown: {json.dumps(markdown_ref.to_dict(), sort_keys=True)}")
    return 0 if evidence["ready_for_github_review"] else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as error:
        print(f"quality evidence failed: {error}", file=sys.stderr)
        raise SystemExit(1)
