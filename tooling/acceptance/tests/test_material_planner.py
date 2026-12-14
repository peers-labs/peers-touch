"""Synthetic self-tests for the material planner and read-only CLI.

Synthetic cases use small in-memory requirement/gate dicts (or tmp_path
ledgers); no real Gate, host or build is executed.  One compatibility test
loads the real tracked ledger read-only and asserts structural invariants and
zero dangling links.
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path

from tooling.acceptance.core.material_planner import (
    GAP_CREDENTIAL,
    GAP_NO_GATE,
    GAP_PLATFORM_PENDING,
    GAP_PROCESS,
    GAP_UNMAPPED,
    MaterialPlanInputError,
    build_material_plan,
    build_plan,
    load_gate_catalog,
    plan_to_json,
)
from tooling.acceptance.core.technique_cards import validate_technique_card

REPO_ROOT = Path(__file__).resolve().parents[3]


def make_requirement(
    requirement_id: str,
    *,
    domain: str = "chat",
    priority: str = "P1",
    status: str = "mapped",
    type_: str = "functional",
    title: str | None = None,
    platforms=None,
    gate_ids=None,
    feature_ids=None,
    capability_ids=None,
    notes: str = "",
    assertions=None,
) -> dict:
    links: dict = {}
    if gate_ids is not None:
        links["gateIds"] = gate_ids
    if feature_ids is not None:
        links["featureIds"] = feature_ids
    if capability_ids is not None:
        links["capabilityIds"] = capability_ids
    return {
        "id": requirement_id,
        "domain": domain,
        "title": title or requirement_id,
        "type": type_,
        "priority": priority,
        "status": "active",
        "proofState": "unproven",
        "mappingStatus": status,
        "platforms": ["desktop"] if platforms is None else platforms,
        "assertions": assertions or [],
        "links": links,
        "notes": notes,
    }


def gate(gate_id: str, *, environment: str = "local", description: str = "") -> dict:
    return {"environment": environment, "tier": "local-evidence", "description": description or gate_id}


def plan_for(requirements, gates=None, graph=None, **kwargs):
    return build_plan(requirements, gates or {}, graph, **kwargs)


def gap_codes(item: dict) -> list[str]:
    return [gap["code"] for gap in item["gaps"]]


class PlannerSyntheticTests(unittest.TestCase):
    def test_deterministic_ordering_domain_priority_id(self) -> None:
        requirements = [
            make_requirement("requirement.channel.z", domain="channel", priority="P0"),
            make_requirement("requirement.chat.b", domain="chat", priority="P3"),
            make_requirement("requirement.chat.a", domain="chat", priority="P0"),
            make_requirement("requirement.agent.a", domain="agent", priority="P0"),
            make_requirement("requirement.mobile.a", domain="mobile", priority="P2"),
        ]
        plan = plan_for(requirements, {"g1": gate("g1")})
        ids = [item["requirementId"] for item in plan["items"]]
        self.assertEqual(
            ids,
            [
                "requirement.chat.a",
                "requirement.chat.b",
                "requirement.agent.a",
                "requirement.mobile.a",
                "requirement.channel.z",
            ],
        )
        first = plan_to_json(plan)
        second = plan_to_json(plan_for(list(reversed(requirements)), {"g1": gate("g1")}))
        self.assertEqual(first, second)

    def test_unmapped_requirement_goes_to_backlog_and_not_planned(self) -> None:
        requirement = make_requirement(
            "requirement.chat.unmapped-one",
            status="unmapped",
            gate_ids=["g1"],
            feature_ids=["f1"],
        )
        plan = plan_for([requirement], {"g1": gate("g1")})
        item = plan["items"][0]
        self.assertFalse(item["plannedExecution"])
        self.assertIn(GAP_UNMAPPED, gap_codes(item))
        self.assertEqual(len(plan["gapBacklog"]), 1)
        self.assertEqual(plan["gapBacklog"][0]["requirementId"], item["requirementId"])
        self.assertTrue(plan["gapBacklog"][0]["blockingGapCodes"])

    def test_no_gate_classified_and_counted(self) -> None:
        requirement = make_requirement("requirement.chat.no-gate", status="mapped")
        plan = plan_for([requirement], {})
        item = plan["items"][0]
        self.assertFalse(item["plannedExecution"])
        self.assertIn(GAP_NO_GATE, gap_codes(item))
        self.assertEqual(plan["totals"]["blockedNoGate"], 1)
        self.assertEqual(plan["totals"]["planned"], 0)

    def test_mapped_with_real_gate_planned_and_capabilities(self) -> None:
        requirement = make_requirement(
            "requirement.chat.send",
            status="mapped",
            gate_ids=["chat-native-e2e"],
            feature_ids=["chat-feature"],
        )
        plan = plan_for([requirement], {"chat-native-e2e": gate("chat-native-e2e")})
        item = plan["items"][0]
        self.assertTrue(item["plannedExecution"])
        self.assertEqual(validate_technique_card(item["techniqueCard"]), [])
        self.assertIn("station.connect", item["readiness"]["requestedCapabilities"])
        # Chat-domain runtime gates request the coarse reset grant.
        self.assertIn("station.reset", item["readiness"]["requestedCapabilities"])
        self.assertEqual(plan["totals"]["planned"], 1)
        self.assertEqual(plan["totals"]["mapped"], 1)

    def test_agent_gate_requests_connect_without_chat_reset(self) -> None:
        requirement = make_requirement(
            "requirement.agent.turn",
            domain="agent",
            status="mapped",
            gate_ids=["agent-turn-e2e"],
        )
        plan = plan_for([requirement], {"agent-turn-e2e": gate("agent-turn-e2e")})
        caps = plan["items"][0]["readiness"]["requestedCapabilities"]
        self.assertEqual(caps, ["station.connect"])

    def test_process_item_excluded_even_with_gate(self) -> None:
        requirement = make_requirement(
            "requirement.chat.merge-conflict",
            status="mapped",
            title="PR#5 合并冲突解决与 FRESHNESS hash 重算",
            notes="[mapping] process/evidence/merge-governance item; not a user-facing feature recipe.",
            gate_ids=["some-gate"],
        )
        plan = plan_for([requirement], {"some-gate": gate("some-gate")})
        item = plan["items"][0]
        self.assertFalse(item["plannedExecution"])
        self.assertIn(GAP_PROCESS, gap_codes(item))
        self.assertIn(item["requirementId"], [entry["requirementId"] for entry in plan["gapBacklog"]])

    def test_lark_jauth_classified_credential_gap(self) -> None:
        requirement = make_requirement(
            "requirement.channel.lark-jauth-combo",
            domain="channel",
            status="partial",
            title="LARK-JAUTH Secret/Client Assertion 四种组合真实验证",
            gate_ids=["lark-07-e2e"],
        )
        plan = plan_for([requirement], {"lark-07-e2e": gate("lark-07-e2e")})
        item = plan["items"][0]
        self.assertIn(GAP_CREDENTIAL, gap_codes(item))
        self.assertEqual(plan["totals"]["gapCounts"].get(GAP_CREDENTIAL), 1)
        # Credential is a readiness prerequisite, not a mapping backlog blocker.
        self.assertTrue(item["plannedExecution"])
        self.assertEqual(plan["gapBacklog"], [])

    def test_platform_pending_for_uncovered_phone_platform(self) -> None:
        requirement = make_requirement(
            "requirement.mobile.queue",
            domain="mobile",
            status="mapped",
            platforms=["ios", "android"],
            gate_ids=["desktop-only-gate"],
        )
        catalog = {"desktop-only-gate": gate("desktop-only-gate", environment="native-tauri-current-profile")}
        plan = plan_for([requirement], catalog)
        item = plan["items"][0]
        self.assertIn(GAP_PLATFORM_PENDING, gap_codes(item))

    def test_mobile_gate_covers_phone_platforms(self) -> None:
        requirement = make_requirement(
            "requirement.mobile.chat",
            domain="mobile",
            status="mapped",
            platforms=["ios"],
            gate_ids=["mobile-sim-e2e"],
        )
        catalog = {"mobile-sim-e2e": gate("mobile-sim-e2e", environment="mobile-simulator")}
        plan = plan_for([requirement], catalog)
        self.assertNotIn(GAP_PLATFORM_PENDING, gap_codes(plan["items"][0]))

    def test_dangling_gate_reference_does_not_invent_gate(self) -> None:
        requirement = make_requirement(
            "requirement.chat.partial-dangle",
            status="partial",
            gate_ids=["real-gate", "ghost-gate"],
        )
        plan = plan_for([requirement], {"real-gate": gate("real-gate")})
        item = plan["items"][0]
        self.assertTrue(item["plannedExecution"])
        self.assertIn("DANGLING_GATE_REFERENCE", gap_codes(item))
        # The ghost gate is not treated as a real execution target.
        self.assertIn("real-gate", item["gateIds"])
        self.assertIn("ghost-gate", item["gateIds"])

    def test_all_dangling_gate_is_no_gate(self) -> None:
        requirement = make_requirement(
            "requirement.chat.only-ghost",
            status="mapped",
            gate_ids=["ghost-gate"],
        )
        plan = plan_for([requirement], {})
        item = plan["items"][0]
        self.assertFalse(item["plannedExecution"])
        self.assertIn(GAP_NO_GATE, gap_codes(item))

    def test_domain_and_priority_filters(self) -> None:
        requirements = [
            make_requirement("requirement.chat.p0", domain="chat", priority="P0"),
            make_requirement("requirement.agent.p3", domain="agent", priority="P3"),
        ]
        plan = plan_for(requirements, {}, domains=["chat"], priorities=["P0"])
        self.assertEqual([i["requirementId"] for i in plan["items"]], ["requirement.chat.p0"])

    def test_graph_verifiedby_merges_gate_links(self) -> None:
        requirement = make_requirement(
            "requirement.chat.graph-only",
            status="mapped",
            gate_ids=[],
        )
        graph = {
            "nodes": [],
            "edges": [
                {
                    "from": "requirement:requirement.chat.graph-only",
                    "to": "gate:graph-gate",
                    "type": "verifiedBy",
                }
            ],
        }
        plan = plan_for([requirement], {"graph-gate": gate("graph-gate")}, graph)
        item = plan["items"][0]
        self.assertEqual(item["gateIds"], ["graph-gate"])
        self.assertTrue(item["plannedExecution"])

    def test_capability_ids_preserved_from_links(self) -> None:
        requirement = make_requirement(
            "requirement.chat.caps",
            status="mapped",
            gate_ids=["g1"],
            capability_ids=["station.reset:chat-scope"],
        )
        plan = plan_for([requirement], {"g1": gate("g1")})
        item = plan["items"][0]
        self.assertEqual(item["capabilityIds"], ["station.reset:chat-scope"])
        # Scoped reset collapses to the coarse readiness capability.
        self.assertIn("station.reset", item["readiness"]["requestedCapabilities"])

    def test_json_is_stable_and_plain_types(self) -> None:
        plan = plan_for([make_requirement("requirement.chat.x", gate_ids=["g1"])], {"g1": gate("g1")})
        text = plan_to_json(plan)
        reparsed = json.loads(text)
        self.assertEqual(reparsed, plan)


class PlannerLoaderTests(unittest.TestCase):
    def test_malformed_gates_yaml_raises_typed_error(self) -> None:
        with temp_workspace() as root:
            (root / "tooling/acceptance").mkdir(parents=True)
            (root / "tooling/acceptance/gates.yaml").write_text("gates: [unclosed\n", encoding="utf-8")
            with self.assertRaises(MaterialPlanInputError) as context:
                load_gate_catalog(root)
            self.assertEqual(context.exception.code, "GATES_YAML_INVALID")

    def test_malformed_requirement_ledger_raises(self) -> None:
        with temp_workspace() as root:
            req_dir = root / "tooling/acceptance/requirements"
            req_dir.mkdir(parents=True)
            (req_dir / "chat.json").write_text("{not json", encoding="utf-8")
            for domain in ("agent", "mobile", "channel"):
                (req_dir / f"{domain}.json").write_text(
                    json.dumps({"schemaVersion": 1, "requirements": []}), encoding="utf-8"
                )
            gates = root / "tooling/acceptance/gates.yaml"
            gates.parent.mkdir(parents=True, exist_ok=True)
            gates.write_text("gates: {}\n", encoding="utf-8")
            with self.assertRaises(MaterialPlanInputError) as context:
                build_material_plan(root)
            self.assertEqual(context.exception.code, "REQUIREMENT_LEDGER_INVALID")


class CliTests(unittest.TestCase):
    def _load_cli(self):
        script = REPO_ROOT / "tooling/scripts/acceptance-material-plan.py"
        spec = importlib.util.spec_from_file_location("acceptance_material_plan_cli_test", script)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_cli_summary_and_out_exit_zero(self) -> None:
        with temp_workspace() as root:
            _write_minimal_ledger(root)
            cli = self._load_cli()
            stdout = io.StringIO()
            with contextlib.redirect_stdout(stdout):
                code = cli.main(["--root", str(root), "--summary"])
            self.assertEqual(code, 0)
            self.assertIn("Material Acceptance Plan", stdout.getvalue())
            self.assertIn("requirements=1", stdout.getvalue())

            out_path = root / "plan.json"
            stdout2 = io.StringIO()
            with contextlib.redirect_stdout(stdout2):
                code = cli.main(["--root", str(root), "--out", str(out_path)])
            self.assertEqual(code, 0)
            self.assertEqual(stdout2.getvalue(), "")
            payload = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertEqual(payload["totals"]["requirements"], 1)

    def test_cli_bad_domain_exits_nonzero(self) -> None:
        with temp_workspace() as root:
            _write_minimal_ledger(root)
            cli = self._load_cli()
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                with self.assertRaises(SystemExit) as context:
                    cli.main(["--root", str(root), "--domain", "nope"])
            self.assertNotEqual(context.exception.code, 0)


class RealLedgerCompatibilityTests(unittest.TestCase):
    """Read-only compatibility with the tracked 116-requirement ledger."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.plan = build_material_plan(REPO_ROOT)
        cls.catalog = load_gate_catalog(REPO_ROOT)

    def test_real_ledger_totals(self) -> None:
        totals = self.plan["totals"]
        self.assertEqual(totals["requirements"], 116)
        self.assertEqual(totals["mapped"] + totals["partial"] + totals["unmapped"], 116)
        self.assertEqual(totals["planned"] + len(self.plan["gapBacklog"]), 116)

    def test_every_card_valid(self) -> None:
        for item in self.plan["items"]:
            errors = validate_technique_card(item["techniqueCard"])
            self.assertEqual(errors, [], msg=f"{item['requirementId']}: {[e.code for e in errors]}")

    def test_zero_dangling_gate_links(self) -> None:
        for item in self.plan["items"]:
            for gate_id in item["gateIds"]:
                self.assertIn(gate_id, self.catalog, msg=f"dangling gate {gate_id}")

    def test_zero_dangling_feature_links(self) -> None:
        feature_ids = set()
        features_dir = REPO_ROOT / "tooling/acceptance/features"
        import yaml

        for path in features_dir.glob("*.yaml"):
            data = yaml.safe_load(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                feature_id = data.get("id") or data.get("featureId")
                if isinstance(feature_id, str):
                    feature_ids.add(feature_id)
            feature_ids.add(path.stem)
        for item in self.plan["items"]:
            for feature_id in item["featureIds"]:
                self.assertIn(feature_id, feature_ids, msg=f"dangling feature {feature_id}")

    def test_graph_links_match_ledger(self) -> None:
        from tooling.acceptance.core.material_planner import graph_gate_index, load_material_graph

        graph = load_material_graph(REPO_ROOT)
        index = graph_gate_index(graph)
        ledger_gates = {
            item["requirementId"]: sorted(set(item["gateIds"]))
            for item in self.plan["items"]
        }
        for requirement_id, graph_ids in index.items():
            # Graph and ledger are the same material projection in this ledger.
            self.assertEqual(sorted(graph_ids), ledger_gates.get(requirement_id, []))

    def test_planned_items_satisfy_contract(self) -> None:
        for item in self.plan["items"]:
            if item["plannedExecution"]:
                self.assertTrue(item["gateIds"])
                self.assertIn(item["status"], {"mapped", "partial"})
                self.assertFalse(any(g["code"] == GAP_PROCESS for g in item["gaps"]))
            else:
                self.assertTrue(
                    any(entry["requirementId"] == item["requirementId"] for entry in self.plan["gapBacklog"])
                )

    def test_deterministic_real_plan(self) -> None:
        again = build_material_plan(REPO_ROOT)
        self.assertEqual(plan_to_json(self.plan), plan_to_json(again))


# ---------------------------------------------------------------------------
# Small filesystem helpers
# ---------------------------------------------------------------------------


@contextmanager
def temp_workspace():
    with tempfile.TemporaryDirectory() as tmp:
        yield Path(tmp)


def _write_minimal_ledger(root: Path) -> None:
    req_dir = root / "tooling/acceptance/requirements"
    req_dir.mkdir(parents=True, exist_ok=True)
    requirement = {
        "id": "requirement.chat.synthetic-one",
        "domain": "chat",
        "title": "Synthetic chat send",
        "type": "functional",
        "priority": "P0",
        "mappingStatus": "mapped",
        "platforms": ["desktop"],
        "assertions": [],
        "links": {"gateIds": ["synthetic-gate"]},
    }
    (req_dir / "chat.json").write_text(
        json.dumps({"schemaVersion": 1, "domain": "chat", "requirements": [requirement]}),
        encoding="utf-8",
    )
    for domain in ("agent", "mobile", "channel"):
        (req_dir / f"{domain}.json").write_text(
            json.dumps({"schemaVersion": 1, "domain": domain, "requirements": []}),
            encoding="utf-8",
        )
    gates_path = root / "tooling/acceptance/gates.yaml"
    gates_path.parent.mkdir(parents=True, exist_ok=True)
    gates_path.write_text(
        "version: 1\ngates:\n  synthetic-gate:\n    environment: local\n    tier: ci-cheap\n    description: synthetic\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    unittest.main(verbosity=2)
