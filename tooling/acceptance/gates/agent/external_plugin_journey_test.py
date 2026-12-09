"""Unit tests for the external-plugin Journey injection entry.

The adapter is generic over any plugin repository manifest; these tests use
temporary manifests and never touch the real peers-plugins checkout or network.
"""

import io
import json
import os
import tempfile
import contextlib
import unittest
from pathlib import Path

from tooling.acceptance.gates.agent import external_plugin_journey as adapter


def _write_manifest(path: Path) -> Path:
    manifest = {
        "schemaVersion": 1,
        "journeyId": "unit-plugin-journey",
        "owner": {"repo": "example/peers-plugins", "subpackage": "unit"},
        "plugin": {"id": "unit", "version": "0.1.0", "kind": "model"},
        "entry": {"runner": "node run-journey.mjs", "timeoutSeconds": 120,
                  "requiredEnv": ["DASHBOARD_USERNAME", "DASHBOARD_PASSWORD"]},
        "scenarios": [
            {"id": "panel-lifecycle", "runner": "node run-journey.mjs"},
            {"id": "data-plane", "runner": "node verify.mjs"},
        ],
    }
    path.write_text(json.dumps(manifest), encoding="utf-8")
    return path


class ExternalPluginJourneyAdapterTest(unittest.TestCase):
    def test_resolve_explicit_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            manifest = _write_manifest(Path(tmp) / "journey.manifest.json")
            resolved = adapter.resolve_manifest("llmbox", str(manifest))
            self.assertEqual(resolved, manifest.resolve())

    def test_resolve_via_plugins_home_env(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "plugins-home"
            manifest_dir = home / "demo" / "acceptance"
            manifest_dir.mkdir(parents=True)
            manifest = _write_manifest(manifest_dir / "journey.manifest.json")
            old = os.environ.get("PEERS_PLUGINS_HOME")
            os.environ["PEERS_PLUGINS_HOME"] = str(home)
            try:
                resolved = adapter.resolve_manifest("demo", None)
                self.assertEqual(resolved, manifest.resolve())
            finally:
                if old is None:
                    os.environ.pop("PEERS_PLUGINS_HOME", None)
                else:
                    os.environ["PEERS_PLUGINS_HOME"] = old

    def test_load_and_select_scenario(self):
        with tempfile.TemporaryDirectory() as tmp:
            manifest_path = _write_manifest(Path(tmp) / "journey.manifest.json")
            manifest = adapter.load_manifest(manifest_path)
            scenario = adapter.select_scenario(manifest, "data-plane")
            self.assertEqual(scenario["runner"], "node verify.mjs")
            with self.assertRaises(KeyError):
                adapter.select_scenario(manifest, "missing")

    def test_resolve_only_prints_plan_and_exits_zero(self):
        with tempfile.TemporaryDirectory() as tmp:
            manifest = _write_manifest(Path(tmp) / "journey.manifest.json")
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = adapter.main(["--manifest", str(manifest), "--scenario", "data-plane",
                                     "--resolve-only"])
            self.assertEqual(code, 0)
            plan = json.loads(buf.getvalue())
            self.assertEqual(plan["journeyId"], "unit-plugin-journey")
            self.assertEqual(plan["argv"], ["node", "verify.mjs"])
            self.assertEqual(plan["cwd"], str(manifest.parent))
            self.assertTrue(plan["mainRepoCommit"])
            self.assertTrue(plan["pluginRepoCommit"])

    def test_missing_manifest_is_blocked_exit_three(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / "nope" / "journey.manifest.json"
            err = io.StringIO()
            with contextlib.redirect_stderr(err):
                code = adapter.main(["--manifest", str(missing)])
            self.assertEqual(code, 3)
            self.assertIn("BLOCKED", err.getvalue())


class ExternalJourneyRegistryDiscoveryTest(unittest.TestCase):
    def test_committed_registry_links_every_journey_to_a_gate(self):
        registry = adapter.load_registry()
        journeys = registry["externalJourneys"]
        self.assertGreaterEqual(len(journeys), 1)
        gates = adapter.gate_ids()
        for entry in journeys:
            self.assertTrue(entry["journeyId"])
            self.assertIn(entry["gateId"], gates,
                          f"registry journey {entry['journeyId']} gate {entry['gateId']} missing from gates.yaml")
            self.assertTrue(entry["ownerRepository"])
            self.assertTrue(entry["manifest"])

    def test_list_command_enumerates_registered_journeys(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = adapter.main(["--list"])
        self.assertEqual(code, 0)
        report = json.loads(buf.getvalue())
        ids = [j["journeyId"] for j in report["journeys"]]
        self.assertIn("llmbox-dashboard-managed-lifecycle", ids)
        llmbox = next(j for j in report["journeys"] if j["journeyId"] == "llmbox-dashboard-managed-lifecycle")
        self.assertTrue(llmbox["gateRegistered"])
        self.assertEqual(llmbox["gateId"], "agent-provider-llmbox-journey")
        # Resolution is environment-dependent (sibling checkout in dev/CI); the
        # registry entry itself must always be enumerated.
        self.assertIn(llmbox["manifestResolved"], (True, False))


if __name__ == "__main__":
    unittest.main()
