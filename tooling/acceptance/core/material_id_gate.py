"""Material identity ingress gate (acceptance-process.md §8).

The gate turns "every new requirement must confirm its materials" into a
fail-closed, ratcheted check over the canonical requirement ledger and the
public product-atlas graph.

A requirement is *material-confirmed* when one of:

* ``mapped`` / ``partial`` — it carries at least one link (feature/capability/
  gate/journey) that resolves to a real graph node;
* ``unmapped`` — it carries an explicit non-empty rationale (``notes``) and its
  id is recorded in the reviewed baseline of acknowledged gaps.

Two ratchets prevent silent drift:

* dangling links and mapped/partial requirements without links always fail;
* an ``unmapped`` requirement that is not in the baseline is a NEW unconfirmed
  requirement and fails until the author either maps it or deliberately
  updates the baseline (a reviewable act).

This is a generic structural checker. It never invents materials or repairs
business injection; missing business mapping is reported as a gap.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping, Sequence

BASELINE_NAME = "material-baseline.json"
BASELINE_SCHEMA = "material-baseline/1"

#: Link kinds projected as first-class graph materials; dangling refs block.
GRAPH_LINK_FIELDS = ("featureIds", "capabilityIds", "gateIds")
#: Journeys are executable acceptance journeys and are not yet projected as
#: graph nodes; a missing node is a tracked projection gap (warning).
JOURNEY_FIELD = "journeyIds"
MAPPED_STATUSES = {"mapped", "partial"}

CODE_DANGLING_LINK = "MATERIAL_DANGLING_LINK"
CODE_MAPPED_WITHOUT_LINKS = "MATERIAL_MAPPED_WITHOUT_LINKS"
CODE_UNMAPPED_WITHOUT_REASON = "MATERIAL_UNMAPPED_WITHOUT_REASON"
CODE_NEW_UNMAPPED = "MATERIAL_NEW_UNMAPPED_REQUIRES_CONFIRMATION"
CODE_BASELINE_INVALID = "MATERIAL_BASELINE_INVALID"
CODE_GRAPH_UNAVAILABLE = "MATERIAL_GRAPH_UNAVAILABLE"
CODE_JOURNEY_NOT_PROJECTED = "MATERIAL_JOURNEY_NOT_ON_GRAPH"


@dataclass(frozen=True)
class MaterialFinding:
    code: str
    severity: str  # blocker | warning
    requirement_id: str | None
    message: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "severity": self.severity,
            "requirementId": self.requirement_id,
            "message": self.message,
        }


@dataclass
class MaterialIdGateReport:
    total_requirements: int = 0
    by_mapping_status: dict[str, int] = field(default_factory=dict)
    findings: list[MaterialFinding] = field(default_factory=list)
    baseline_present: bool = False
    graph_loaded: bool = False

    @property
    def blockers(self) -> list[MaterialFinding]:
        return [item for item in self.findings if item.severity == "blocker"]

    @property
    def ok(self) -> bool:
        return not self.blockers

    def to_dict(self) -> dict[str, Any]:
        return {
            "artifactKind": "material-id-gate-report",
            "schema": "material-id-gate/1",
            "ok": self.ok,
            "totalRequirements": self.total_requirements,
            "byMappingStatus": dict(sorted(self.by_mapping_status.items())),
            "baselinePresent": self.baseline_present,
            "graphLoaded": self.graph_loaded,
            "blockerCount": len(self.blockers),
            "findings": [item.to_dict() for item in self.findings],
        }


def load_requirements(requirements_dir: str | Path) -> list[dict[str, Any]]:
    """Load every domain ledger except index.json, de-duplicated by id."""
    directory = Path(requirements_dir)
    requirements: list[dict[str, Any]] = []
    seen: set[str] = set()
    for path in sorted(directory.glob("*.json")):
        if path.name == "index.json":
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        domain = data.get("domain", path.stem)
        for requirement in data.get("requirements", []):
            if not isinstance(requirement, dict) or "id" not in requirement:
                continue
            requirement = dict(requirement)
            requirement.setdefault("domain", domain)
            if requirement["id"] in seen:
                continue
            seen.add(requirement["id"])
            requirements.append(requirement)
    return requirements


def load_graph_node_ids(graph_path: str | Path | None) -> set[str] | None:
    if not graph_path:
        return None
    path = Path(graph_path)
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    nodes = data.get("nodes", [])
    return {str(node.get("id")) for node in nodes if isinstance(node, dict) and node.get("id")}


def load_baseline(path: str | Path) -> dict[str, Any] | None:
    baseline_path = Path(path)
    if not baseline_path.is_file():
        return None
    data = json.loads(baseline_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        return None
    return data


def build_baseline(requirements: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Construct the reviewed-acknowledgement baseline from the ledger."""
    known = sorted(r["id"] for r in requirements if r.get("id"))
    acknowledged_unmapped = sorted(
        r["id"] for r in requirements if r.get("mappingStatus") == "unmapped"
    )
    return {
        "schemaVersion": BASELINE_SCHEMA,
        "knownRequirementIds": known,
        "acknowledgedUnmappedIds": acknowledged_unmapped,
    }


def evaluate_material_ids(
    requirements_dir: str | Path,
    *,
    graph_path: str | Path | None = None,
    baseline_path: str | Path | None = None,
) -> MaterialIdGateReport:
    """Evaluate the ingress gate. Pure with respect to the repository."""
    report = MaterialIdGateReport()
    requirements = load_requirements(requirements_dir)
    report.total_requirements = len(requirements)

    for requirement in requirements:
        status = str(requirement.get("mappingStatus", "")).strip() or "unmapped"
        report.by_mapping_status[status] = report.by_mapping_status.get(status, 0) + 1

    node_ids = load_graph_node_ids(graph_path)
    report.graph_loaded = node_ids is not None
    if graph_path and node_ids is None:
        report.findings.append(
            MaterialFinding(
                CODE_GRAPH_UNAVAILABLE, "warning", None,
                f"graph not available at {graph_path}; link resolution skipped",
            )
        )

    baseline = None
    if baseline_path is not None:
        baseline = load_baseline(baseline_path)
        report.baseline_present = baseline is not None
        if baseline is not None and baseline.get("schemaVersion") != BASELINE_SCHEMA:
            report.findings.append(
                MaterialFinding(
                    CODE_BASELINE_INVALID, "blocker", None,
                    "baseline schemaVersion must be " + BASELINE_SCHEMA,
                )
            )

    acknowledged_unmapped: set[str] = set()
    if isinstance(baseline, dict):
        raw = baseline.get("acknowledgedUnmappedIds", [])
        if isinstance(raw, list):
            acknowledged_unmapped = {str(item) for item in raw}

    unprojected_journeys: set[str] = set()

    for requirement in requirements:
        requirement_id = str(requirement.get("id", ""))
        status = str(requirement.get("mappingStatus", "unmapped"))
        links = requirement.get("links") if isinstance(requirement.get("links"), dict) else {}

        graph_links: list[tuple[str, str]] = []
        for field in GRAPH_LINK_FIELDS:
            values = links.get(field, [])
            if isinstance(values, list):
                for value in values:
                    if isinstance(value, str) and value:
                        graph_links.append((field, value))

        journey_ids = [
            value
            for value in links.get(JOURNEY_FIELD, [])
            if isinstance(value, str) and value
        ] if isinstance(links.get(JOURNEY_FIELD, []), list) else []
        has_any_link = bool(graph_links or journey_ids)

        if status in MAPPED_STATUSES:
            if not has_any_link:
                report.findings.append(
                    MaterialFinding(
                        CODE_MAPPED_WITHOUT_LINKS, "blocker", requirement_id,
                        f"{status} requirement must link at least one material",
                    )
                )
            elif node_ids is not None:
                for field, linked_id in graph_links:
                    if linked_id not in node_ids:
                        report.findings.append(
                            MaterialFinding(
                                CODE_DANGLING_LINK, "blocker", requirement_id,
                                f"{field} '{linked_id}' does not resolve in the graph",
                            )
                        )
                for journey_id in journey_ids:
                    if journey_id not in node_ids:
                        unprojected_journeys.add(journey_id)

        if status == "unmapped":
            notes = str(requirement.get("notes", "")).strip()
            if not notes:
                report.findings.append(
                    MaterialFinding(
                        CODE_UNMAPPED_WITHOUT_REASON, "blocker", requirement_id,
                        "unmapped requirement must carry explicit notes explaining the gap",
                    )
                )
            if requirement_id and requirement_id not in acknowledged_unmapped:
                report.findings.append(
                    MaterialFinding(
                        CODE_NEW_UNMAPPED, "blocker", requirement_id,
                        "new unmapped requirement must be mapped to materials or "
                        "explicitly added to the reviewed material baseline",
                    )
                )

    for journey_id in sorted(unprojected_journeys):
        report.findings.append(
            MaterialFinding(
                CODE_JOURNEY_NOT_PROJECTED, "warning", None,
                f"journey '{journey_id}' is referenced by requirements but is not "
                "projected as a graph node yet",
            )
        )

    return report
