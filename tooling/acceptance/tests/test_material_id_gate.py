"""Synthetic tests for the material identity ingress gate."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from tooling.acceptance.core.material_id_gate import (
    CODE_DANGLING_LINK,
    CODE_MAPPED_WITHOUT_LINKS,
    CODE_NEW_UNMAPPED,
    CODE_UNMAPPED_WITHOUT_REASON,
    build_baseline,
    evaluate_material_ids,
)


def _write_ledger(directory: Path, requirements: list[dict], domain: str = "chat") -> Path:
    req_dir = directory / "requirements"
    req_dir.mkdir(parents=True, exist_ok=True)
    (req_dir / f"{domain}.json").write_text(
        json.dumps({"schemaVersion": "1.0", "domain": domain, "requirements": requirements}),
        encoding="utf-8",
    )
    graph = directory / "graph.json"
    graph.write_text(
        json.dumps({"nodes": [{"id": "feat.a"}, {"id": "gate.a"}]}), encoding="utf-8"
    )
    return req_dir, graph


def _req(req_id: str, status: str = "mapped", **links) -> dict:
    base = {
        "id": req_id,
        "title": "Requirement " + req_id,
        "domain": "chat",
        "priority": "P1",
        "status": "active",
        "proofState": "unproven",
        "mappingStatus": status,
        "sourceRefs": [{"system": "other", "id": "S1"}],
        "assertions": ["something observable"],
    }
    if links:
        base["links"] = links
    return base


class MaterialIdGateTests(unittest.TestCase):
    def test_mapped_with_resolving_links_passes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            req_dir, graph = _write_ledger(
                root, [_req("requirement.chat.a", featureIds=["feat.a"], gateIds=["gate.a"])]
            )
            report = evaluate_material_ids(req_dir, graph_path=graph)
            self.assertTrue(report.ok, [f.message for f in report.blockers])
            self.assertEqual(report.total_requirements, 1)

    def test_mapped_without_any_link_blocks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            req_dir, graph = _write_ledger(root, [_req("requirement.chat.a")])
            report = evaluate_material_ids(req_dir, graph_path=graph)
            codes = {f.code for f in report.blockers}
            self.assertIn(CODE_MAPPED_WITHOUT_LINKS, codes)

    def test_dangling_graph_link_blocks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            req_dir, graph = _write_ledger(
                root, [_req("requirement.chat.a", featureIds=["feat.missing"])]
            )
            report = evaluate_material_ids(req_dir, graph_path=graph)
            self.assertTrue(any(f.code == CODE_DANGLING_LINK for f in report.blockers))

    def test_unmapped_without_notes_blocks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            req_dir, graph = _write_ledger(root, [_req("requirement.chat.a", "unmapped")])
            report = evaluate_material_ids(req_dir, graph_path=graph)
            self.assertIn(
                CODE_UNMAPPED_WITHOUT_REASON, {f.code for f in report.blockers}
            )

    def test_new_unmapped_not_in_baseline_blocks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            req = _req("requirement.chat.new", "unmapped")
            req["notes"] = "not mapped yet"
            req_dir, graph = _write_ledger(root, [req])
            baseline = root / "baseline.json"
            baseline.write_text(
                json.dumps({"schemaVersion": "material-baseline/1",
                            "knownRequirementIds": [], "acknowledgedUnmappedIds": []}),
                encoding="utf-8",
            )
            report = evaluate_material_ids(
                req_dir, graph_path=graph, baseline_path=baseline
            )
            self.assertIn(CODE_NEW_UNMAPPED, {f.code for f in report.blockers})

    def test_baseline_acknowledged_unmapped_passes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            req = _req("requirement.chat.known", "unmapped")
            req["notes"] = "tracked gap"
            req_dir, graph = _write_ledger(root, [req])
            baseline = root / "baseline.json"
            baseline.write_text(
                json.dumps({
                    "schemaVersion": "material-baseline/1",
                    "knownRequirementIds": ["requirement.chat.known"],
                    "acknowledgedUnmappedIds": ["requirement.chat.known"],
                }),
                encoding="utf-8",
            )
            report = evaluate_material_ids(
                req_dir, graph_path=graph, baseline_path=baseline
            )
            self.assertTrue(report.ok, [f.message for f in report.blockers])

    def test_ratchet_registers_new_unmapped_only_after_baseline_update(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            reqs = [
                _req("requirement.chat.a", "unmapped"),
                _req("requirement.chat.b", featureIds=["feat.a"]),
            ]
            reqs[0]["notes"] = "gap a"
            req_dir, graph = _write_ledger(root, reqs)
            baseline = build_baseline(reqs)
            self.assertEqual(
                baseline["acknowledgedUnmappedIds"], ["requirement.chat.a"]
            )
            baseline_path = root / "baseline.json"
            baseline_path.write_text(json.dumps(baseline), encoding="utf-8")
            report = evaluate_material_ids(
                req_dir, graph_path=graph, baseline_path=baseline_path
            )
            # The acknowledged unmapped 'a' and linked mapped 'b' both pass.
            self.assertTrue(report.ok, [f.message for f in report.blockers])
            self.assertFalse(any(
                f.code == CODE_NEW_UNMAPPED and f.requirement_id == "requirement.chat.a"
                for f in report.blockers
            ))

    def test_journey_not_projected_is_warning_not_blocker(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            req = _req("requirement.chat.a", journeyIds=["some_journey"])
            req_dir, graph = _write_ledger(root, [req])
            report = evaluate_material_ids(req_dir, graph_path=graph)
            self.assertTrue(report.ok)
            self.assertTrue(
                any(f.code == "MATERIAL_JOURNEY_NOT_ON_GRAPH" and f.severity == "warning"
                    for f in report.findings)
            )


if __name__ == "__main__":
    unittest.main()
