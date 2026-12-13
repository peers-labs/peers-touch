"""Synthetic scope contracts; these tests never claim product proof."""

from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

from tooling.acceptance.core.execution_budget import (
    ExecutionBudgetError, ExecutionDeadline, GateExecution, GateTimeLimits,
)
from tooling.acceptance.core.requirement_scope import (
    compile_requirement_scope, coverage_report, parse_limits, scoped_dispatch, validate_source_reference,
)


ROOT = Path(__file__).resolve().parents[3]


def variant(identifier="native", cell="desktop-macos-native", stations=("s1",),
            federations=()):
    return {
        "id": identifier, "runtimeCell": cell, "conditions": ["initial-state"],
        "evidenceClass": "UI", "topology": {
            "stations": list(stations), "federations": list(federations),
            "relays": [], "actors": ["owner"],
            "clients": [{
                "id": "client", "kind": "desktop", "platform": "macos",
                "deviceKind": "native", "device": "device1", "actor": "owner",
                "station": stations[0],
            }],
        },
    }


def feature(identifier, gate, consumes=(), dependencies=()):
    return {
        "id": identifier, "domain": "synthetic", "required_gates": [gate],
        "execution": {"consumes": list(consumes), "cases": [{
            "id": "journey", "producerGate": gate, "sourcePaths": [f"src/{identifier}/*"],
            "steps": [f"{identifier}/entry"], "assertions": [f"{identifier}/visible"],
            "dependencies": list(dependencies), "variants": [variant()],
            "unitVariants": ["native"], "minimumSeconds": 1,
        }]},
    }


class RequirementScopeTest(unittest.TestCase):
    def setUp(self):
        self.definitions = {name: {"command": "true"} for name in ("a", "b", "c", "d")}
        self.features = [feature("alpha", "a"), feature("beta", "b")]

    def scope(self, **kwargs):
        return compile_requirement_scope(
            self.definitions,
            {"features": self.features, "capabilities": [], "rules": [], "domains": []},
            {"changed_paths": [], "selected_gates": [], "impacted_features": []},
            **kwargs,
        )

    def test_reverse_impact_does_not_spread_from_unchanged_shared_prerequisite(self):
        self.features = [
            feature("auth", "a"), feature("first", "b", ["auth"]),
            feature("second", "c", ["auth"]),
        ]
        scope = self.scope(feature_ids=["first"])
        self.assertEqual(scope["targetFeatureIds"], ["first"])
        self.assertEqual(scope["consumerFeatureIds"], [])
        self.assertEqual(scope["prerequisiteFeatureIds"], ["auth"])
        self.assertEqual(set(scope["executionGraph"]["dispatchGateIds"]), {"a", "b"})
        scope = self.scope(feature_ids=["auth"])
        self.assertEqual(scope["consumerFeatureIds"], ["first", "second"])

    def test_consumption_cycle_is_legal_but_execution_cycle_is_rejected(self):
        self.features = [feature("alpha", "a", ["beta"]), feature("beta", "b", ["alpha"])]
        self.assertTrue(self.scope(feature_ids=["alpha"])["ready"])
        for first, second in (("alpha", "beta"), ("beta", "alpha")):
            next(item for item in self.features if item["id"] == first)["execution"]["cases"][0][
                "dependencies"
            ] = [{"kind": "proof", "case": f"{second}/journey"}]
        with self.assertRaisesRegex(ExecutionBudgetError, "cycle"):
            self.scope(feature_ids=["alpha"])

    def test_spatial_dependency_selects_without_ordering(self):
        self.features[0]["execution"]["cases"][0]["dependencies"] = [
            {"kind": "spatial", "case": "beta/journey"},
        ]
        scope = self.scope(feature_ids=["alpha"])
        self.assertEqual(set(scope["executionGraph"]["dispatchGateIds"]), {"a", "b"})
        self.assertEqual(scope["executionGraph"]["dependencies"]["a"], [])

    def test_same_producer_private_order_never_waits_for_own_formal_proof(self):
        self.features[1]["required_gates"] = ["a"]
        self.features[1]["execution"]["cases"][0]["producerGate"] = "a"
        self.features[1]["execution"]["cases"][0]["dependencies"] = [
            {"kind": "temporal", "case": "alpha/journey"},
        ]
        scope = self.scope(feature_ids=["beta"])
        self.assertEqual(scope["caseOrder"], ["alpha/journey", "beta/journey"])
        self.assertEqual(scope["executionGraph"]["dispatchGateIds"], ["a"])
        self.features[1]["execution"]["cases"][0]["dependencies"][0]["kind"] = "proof"
        with self.assertRaisesRegex(ExecutionBudgetError, "unsealed Suite"):
            self.scope(feature_ids=["beta"])

    def test_complete_producer_cannot_be_reduced_by_case_selection(self):
        self.features[1]["required_gates"] = ["a"]
        self.features[1]["execution"]["cases"][0]["producerGate"] = "a"
        scope = self.scope(feature_ids=["alpha"])
        self.assertEqual(scope["caseOrder"], ["alpha/journey", "beta/journey"])
        self.assertEqual(len(scope["matrix"]), 2)

    def test_multifederation_does_not_force_three_stations(self):
        self.features[0]["execution"]["cases"][0]["variants"] = [variant(federations=(
            {"id": "f1", "members": {"s1": "active"}},
            {"id": "f2", "members": {"s1": "active"}},
        ))]
        scope = self.scope(feature_ids=["alpha"], group="multi-federation", limits={"stations": 1})
        self.assertTrue(scope["ready"])
        self.assertEqual(scope["resolvedScale"]["stations"], 1)
        self.assertEqual(scope["resolvedScale"]["federations"], 2)
        self.assertEqual(scope["scaleHint"]["stations"], 3)

    def test_hard_limit_preserves_matrix_and_names_shortfall(self):
        self.features[0]["execution"]["cases"][0]["variants"] = [
            variant(stations=("s1", "s2")),
        ]
        scope = self.scope(feature_ids=["alpha"], limits={"stations": 1})
        self.assertFalse(scope["ready"])
        self.assertEqual(len(scope["matrix"]), 1)
        self.assertEqual(scope["matrix"][0]["violations"][0]["shortfall"], 1)

    def test_same_producer_unions_live_roles_before_applying_limits(self):
        self.features[1]["required_gates"] = ["a"]
        self.features[1]["execution"]["cases"][0]["producerGate"] = "a"
        topology = self.features[1]["execution"]["cases"][0]["variants"][0]["topology"]
        topology["actors"] = ["receiver"]
        topology["clients"][0].update(id="receiver-client", device="receiver-device", actor="receiver")
        scope = self.scope(feature_ids=["alpha"], limits={"desktop": 1})
        self.assertEqual(scope["resolvedScale"]["desktop"], 2)
        self.assertEqual(len(scope["executionUnits"]), 1)
        self.assertFalse(scope["ready"])
        self.assertTrue(all(row["violations"] for row in scope["matrix"]))

    def test_conflicting_client_binding_cannot_share_a_runtime(self):
        self.features[1]["required_gates"] = ["a"]
        self.features[1]["execution"]["cases"][0]["producerGate"] = "a"
        self.features[1]["execution"]["cases"][0]["variants"][0]["topology"]["clients"][0]["device"] = "foreign"
        with self.assertRaisesRegex(ExecutionBudgetError, "conflicting client role"):
            self.scope(feature_ids=["alpha"])

    def test_cross_producer_temporal_state_is_not_replaced_by_formal_proof(self):
        self.features[0]["execution"]["cases"][0]["dependencies"] = [
            {"kind": "temporal", "case": "beta/journey"},
        ]
        scope = self.scope(feature_ids=["alpha"])
        self.assertFalse(scope["ready"])
        self.assertEqual(scope["executionGraph"]["dependencies"]["a"], [])
        self.assertIn("shared Suite owner", scope["gaps"][0]["detail"])

    def test_global_dispatch_preserves_each_platform_obligation(self):
        self.features[0]["execution"]["cases"][0]["variants"].append(
            variant("linux", "desktop-linux-native"),
        )
        scope = self.scope(mode="global", feature_ids=["alpha"])
        gates = scoped_dispatch([{"id": "a"}], scope)
        self.assertEqual(len(gates), 2)
        self.assertEqual({gate["requirementUnit"]["runtimeCell"] for gate in gates},
                         {"desktop-macos-native", "desktop-linux-native"})
        results = [{"id": "a", "runtimeCell": gate["requirementUnit"]["runtimeCell"],
                    "status": "passed", "proofStatus": "PROVEN", "cleanupStatus": "passed"}
                   for gate in gates]
        self.assertEqual(coverage_report(scope, results)["V"], 0)
        self.assertEqual(scope["minimumSeconds"], 2)

    def test_contract_references_resolve_original_symbols_and_assertions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "gate.py").write_text("REQUIRED = frozenset({'visible'})\\nclass Gate:\\n    def run(self): pass\\n".replace("\\n", "\n"))
            validate_source_reference("gate.py#Gate.run", root)
            validate_source_reference("gate.py#REQUIRED:visible", root)
            for reference in ("gate.py#REQUIRED:absent", "missing.py#run", "../outside.py#run", "gate.py#Gate.absent"):
                with self.assertRaises(ExecutionBudgetError):
                    validate_source_reference(reference, root)

    def test_global_keeps_uninjected_product_requirements(self):
        self.features.append({"id": "unmapped", "domain": "synthetic", "required_gates": []})
        scope = self.scope(mode="global")
        self.assertFalse(scope["ready"])
        self.assertIn("unmapped", scope["targetFeatureIds"])
        self.assertEqual(scope["gaps"][0]["slot"], "unmapped.execution")

    def test_unknown_dependency_fails_closed(self):
        self.features[0]["execution"]["cases"][0]["dependencies"] = [
            {"kind": "temporal", "case": "missing/entry"},
        ]
        with self.assertRaisesRegex(ExecutionBudgetError, "unknown Case"):
            self.scope(feature_ids=["alpha"])

    def test_blocked_accounting_and_other_platform_do_not_prove_coverage(self):
        scope = self.scope(feature_ids=["alpha"])
        result = {"id": "a", "status": "blocked", "proofStatus": "UNPROVEN",
                  "runtimeCell": "desktop-macos-native"}
        report = coverage_report(scope, [result])
        self.assertEqual((report["N"], report["E"], report["V"], report["K"]), (1, 0, 0, 1))
        result.update(status="passed", proofStatus="PROVEN", cleanupStatus="passed",
                      runtimeCell="desktop-linux-native")
        self.assertEqual(coverage_report(scope, [result])["V"], 0)
        result["runtimeCell"] = "desktop-macos-native"
        self.assertEqual(coverage_report(scope, [result])["V"], 0)
        result["originRunId"] = "original"
        self.assertEqual(coverage_report(scope, [result])["E"], 0)

    def test_coverage_reads_original_complete_assertions_and_evidence_class(self):
        from tooling.acceptance.core import ArtifactRef

        scope = self.scope(feature_ids=["alpha"])
        ref = ArtifactRef("a" * 16, "a", "20261126T000000000000Z-" + "a" * 32,
                          "report.json", "a" * 64, "application/json").to_dict()
        evidence_ref = {**ref, "path": "evidence.json"}
        result = {"id": "a", "runtimeCell": "desktop-macos-native",
                  "status": "passed", "proofStatus": "PROVEN", "cleanupStatus": "passed"}
        observations = {
            reference: {"passed": True, "assertionName": "visible", "evidenceClass": "UI",
                        "artifactRefs": [evidence_ref]}
            for reference in ("alpha/entry", "alpha/visible")
        }
        report = {"runtime": {"requirementEvidence": observations},
                  "assertions": [{"name": "visible", "passed": True}]}
        manifest = {"result": {"sourceArtifact": ref, "requirementUnit": scope["executionUnits"][0]},
                    "artifacts": {"report": ref, "evidence": evidence_ref}}
        store = mock.Mock()
        store.read_json.return_value = report
        with mock.patch("tooling.acceptance.core.proof.read_gate_proof", return_value=manifest):
            self.assertEqual(coverage_report(scope, [result], store=store, source={})["V"], 1)
            observations["alpha/entry"]["evidenceClass"] = "HARNESS"
            self.assertEqual(coverage_report(scope, [result], store=store, source={})["V"], 0)
            observations["alpha/entry"]["evidenceClass"] = "UI"
            report["assertions"][0]["passed"] = False
            self.assertEqual(coverage_report(scope, [result], store=store, source={})["V"], 0)
            report["assertions"][0]["passed"] = True
            manifest["result"]["requirementUnit"] = {**scope["executionUnits"][0], "topology": {}}
            self.assertEqual(coverage_report(scope, [result], store=store, source={})["V"], 0)

    def test_proof_dependencies_bind_matching_cells(self):
        self.features[0]["execution"]["cases"][0]["dependencies"] = [
            {"kind": "proof", "case": "beta/journey"},
        ]
        for value in self.features:
            value["execution"]["cases"][0]["variants"].append(variant("linux", "desktop-linux-native"))
        scope = self.scope(mode="global", feature_ids=["alpha"])
        for unit in scope["executionUnits"]:
            if unit["producerGate"] == "a":
                self.assertEqual(unit["prerequisiteUnits"], [
                    {"gateId": "b", "runtimeCell": unit["runtimeCell"]},
                ])

    def test_mandatory_window_is_inside_total_budget(self):
        scope = self.scope(feature_ids=["alpha"], request_seconds=0.5)
        self.assertEqual(scope["infeasible"], ["mandatory-observation-window"])

    def test_duplicate_and_unknown_resource_limits_are_rejected(self):
        self.assertEqual(parse_limits(["stations=2", "mobile=0"]), {"stations": 2, "mobile": 0})
        for limits in (["station=1"], ["stations=-1"], ["stations=1", "stations=2"]):
            with self.assertRaises(ExecutionBudgetError):
                parse_limits(limits)

    def test_cleanup_and_publish_cannot_extend_total_deadline(self):
        start = time.monotonic()
        execution = GateExecution("synthetic", GateTimeLimits(0.03, 0.03), start + 0.12)
        with self.assertRaises(ExecutionDeadline):
            execution.call("operation", time.sleep, 1)
        execution.call("cleanup", lambda: None, phase="cleanup")
        execution.call("publish", lambda: None, phase="publish")
        self.assertLess(time.monotonic() - start, 0.12)
        self.assertLessEqual(execution.ends["publish"], start + 0.12)

    def test_runner_default_unit_uses_registry_without_loading_a_formal_plan(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            # Isolate machine-dev/Home state so the subprocess cannot resolve the
            # developer's active Profile and probe its live Station; otherwise a
            # local HEAD/Station commit mismatch blocks this hermetic dry run.
            home = root / "home"
            home.mkdir()
            (root / "features").mkdir()
            (root / "capabilities").mkdir()
            (root / "gates.yaml").write_text(json.dumps({"gates": self.definitions}))
            (root / "registry.yaml").write_text(json.dumps({"rules": [{
                "id": "synthetic-impact", "when": {"paths": ["src/alpha/*"]},
                "features": ["alpha"], "require": ["a"],
            }]}))
            (root / "features/alpha.yaml").write_text(json.dumps(self.features[0]))
            environment = {**os.environ, "HOME": str(home)}
            completed = subprocess.run([
                sys.executable, str(ROOT / "tooling/scripts/acceptance-run.py"),
                "--gates", str(root / "gates.yaml"), "--changed-file", "src/alpha/view.ts",
                "--dry-run",
            ], cwd=ROOT, env=environment, text=True, capture_output=True, timeout=60)
            self.assertEqual(completed.returncode, 0, completed.stdout + completed.stderr)
            preview = json.loads(next(line[9:] for line in completed.stdout.splitlines()
                                      if line.startswith("preview: ")))
            self.assertEqual(preview["requirementScope"]["coverageMode"], "unit")
            self.assertEqual(preview["executionGraph"]["dispatchGateIds"], ["a"])
            self.assertEqual(preview["proofStatus"], "UNPROVEN")

    def test_real_runner_two_cells_seals_original_proof_and_resumes_full_scope(self):
        from tooling.acceptance.core import ArtifactRef, EvidenceStore

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            # Isolate machine-dev/Home state so readiness cannot resolve the
            # developer's live Profile/Station and abort before the run pointer
            # is published (the cross-run "latest pointer unavailable" flake).
            home = root / "home"
            home.mkdir()
            (root / "features").mkdir()
            script = root / "producer.py"
            marker = root / "attempts"
            script.write_text(
                "import json,os,time,sys\nfrom pathlib import Path\n"
                f"sys.path.insert(0,{str(ROOT)!r})\n"
                "from tooling.acceptance.core.evidence_store import write_current_json,current_artifact_ref\n"
                f"repo=Path({str(ROOT)!r});marker=Path({str(marker)!r})\n"
                "unit=json.loads(os.environ['PT_ACCEPTANCE_REQUIREMENT_UNIT'])\n"
                "cell=unit['runtimeCell'];prior=marker.read_text() if marker.exists() else ''\n"
                "marker.write_text(prior+cell+'\\n')\n"
                "if cell=='desktop-linux-native' and cell not in prior:time.sleep(10)\n"
                "write_current_json('evidence/observation.json',{'kind':'synthetic-structure-observation'},repo_root=repo)\n"
                "ref=current_artifact_ref('evidence/observation.json',repo_root=repo).to_dict()\n"
                "observations={r:{'assertionName':'visible','passed':True,'evidenceClass':'STRUCTURE','artifactRefs':[ref]} "
                "for r in ['alpha/entry','alpha/visible']}\n"
                "write_current_json('reports/producer.json',{'artifactKind':'acceptance-gate-evidence-report',"
                "'gateId':'a','gate':'a','phase':'synthetic','bom':[],'spec':[],"
                "'status':'PASS','completionStatus':'DONE','proofStatus':'PROVEN',"
                "'assertions':[{'name':'visible','passed':True}],"
                "'runtime':{'runtimeCell':cell,'requirementEvidence':observations}},repo_root=repo)\n"
            )
            value = feature("alpha", "a")
            value["execution"]["cases"][0]["variants"].append(variant("linux", "desktop-linux-native"))
            value["execution"]["cases"][0]["unitVariants"] = ["native", "linux"]
            for item in value["execution"]["cases"][0]["variants"]:
                item["evidenceClass"] = "STRUCTURE"
            (root / "features/alpha.yaml").write_text(json.dumps(value))
            (root / "gates.yaml").write_text(json.dumps({"gates": {
                "a": {"argv": [sys.executable, str(script)], "tier": "ci-structure"},
            }}))
            (root / "registry.yaml").write_text(json.dumps({"rules": []}))
            policy = root / "budget.json"
            policy.write_text(json.dumps({
                # Source hashing and evidence sealing are part of the request.
                # Keep the deliberate ten-second Linux stall beyond the budget.
                "requestSeconds": 8, "planningSeconds": 3,
                "lifecycle": {"cleanupSeconds": 1, "publishSeconds": 1}, "gates": {},
            }))
            command = [sys.executable, str(ROOT / "tooling/scripts/acceptance-run.py"),
                       "--gates", str(root / "gates.yaml"), "--feature", "alpha",
                       "--execution-budget", str(policy)]
            environment = {
                **os.environ,
                "HOME": str(home),
                "PT_ACCEPTANCE_ARTIFACT_ROOT": str(root / "evidence"),
            }
            first = subprocess.run(command, cwd=ROOT, env=environment, text=True,
                                   capture_output=True, timeout=15)
            self.assertNotEqual(first.returncode, 0)
            self.assertIn("run: ", first.stdout, first.stdout + first.stderr)
            store = EvidenceStore(root / "evidence", worktree=ROOT)
            prior = store.latest_manifest_ref("acceptance-run")
            manifest = store.read_run_manifest(prior, manifest_sha256=prior.sha256)
            report = store.read_json(ArtifactRef.from_dict(manifest["artifacts"]["run"]))
            self.assertEqual((report["requirementScope"]["N"], report["requirementScope"]["V"]), (2, 1),
                             "\n".join(store.resolve(ArtifactRef.from_dict(result["log"])).read_text()
                                       for result in report["results"] if result.get("log"))
                             + first.stdout + first.stderr)
            session = store.read_json(ArtifactRef.from_dict(manifest["artifacts"]["execution-session"]))
            self.assertEqual(session["state"], "PAUSED_REQUEST_EXHAUSTED", first.stdout + first.stderr)
            self.assertEqual(set(session["requiredGateIds"]), {
                "a::desktop-macos-native", "a::desktop-linux-native",
            })
            resume = root / "resume.json"
            resume.write_text(json.dumps(prior.to_dict()))
            second = subprocess.run(command + ["--resume-session", str(resume)], cwd=ROOT,
                                    env=environment, text=True, capture_output=True, timeout=15)
            self.assertEqual(second.returncode, 0, second.stdout + second.stderr)
            latest = store.latest("acceptance-run")
            report = store.read_json(ArtifactRef.from_dict(latest["artifacts"]["run"]))
            self.assertEqual(tuple(report["requirementScope"][key] for key in ("N", "E", "V", "K")),
                             (2, 2, 2, 2))
            self.assertEqual(len(report["results"]), 2)
            self.assertEqual({result["id"] for result in report["results"]}, {"a"})
            session = store.read_json(ArtifactRef.from_dict(latest["artifacts"]["execution-session"]))
            self.assertEqual(session["state"], "QUALIFIED")
            self.assertEqual(len(session["requests"]), 2)


if __name__ == "__main__":
    unittest.main()
