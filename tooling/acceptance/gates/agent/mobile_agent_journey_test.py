"""Source regressions for the original Mobile Agent Suite identity binding."""
from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from tooling.acceptance.core import DriverError, SuiteRuntimeError
from tooling.acceptance.gates.agent.mobile_agent_journey import MobileAgentDirectoryGate

COMMIT = "0123456789abcdef0123456789abcdef01234567"


class MobileAgentSuiteSourceTests(unittest.TestCase):
    def prepare(self):
        gate = MobileAgentDirectoryGate()
        specs = [
            SimpleNamespace(client_id=client, platform=platform)
            for client, platform in (("sim-ios", "ios"), ("sim-android", "android"))
        ]
        sessions = {spec.client_id: MagicMock(client_id=spec.client_id) for spec in specs}
        for session in sessions.values():
            session.call_action.side_effect = DriverError("originalReadDenied.403")
        gate._reject_credentials = MagicMock()
        gate._client_specs = MagicMock(return_value=specs)
        gate._start_social_session = MagicMock(side_effect=lambda _, __, spec: sessions[spec.client_id])
        gate._verify_build_identity = MagicMock(return_value={"verified": True})
        gate._load_actors = MagicMock(return_value={
            client: SimpleNamespace(role=role) for client, role in
            (("sim-ios", "alice"), ("sim-android", "bob"))
        })
        gate._prepare_actor_identity = MagicMock(return_value={"prepared": True})
        gate._prepare_search_actor_identity = MagicMock()

        def scenario(scenario_id, *_):
            result = {
                "uiAction": f"{scenario_id}:action",
                "receiverAssertion": f"{scenario_id}:receiver",
                "supportingObservation": f"{scenario_id}:original",
            }
            if scenario_id.endswith("directory"):
                result["peerId"] = f"peer-{scenario_id}"
            return result

        gate.run_scenario = MagicMock(side_effect=scenario)
        artifacts = MagicMock(run_id="suite-source-regression")
        manifest = {
            "source": {"commit": COMMIT, "workspaceDigest": "clean"},
            "runId": "original-fixture-epoch",
            "mobileSimulator": {
                "appium": {"serverUrl": "http://test-appium"},
                "applications": {"ios": {"buildIdentity": {}}, "android": {"buildIdentity": {}}},
            },
        }
        return gate, artifacts, manifest

    def test_workspace_state_does_not_replace_the_exact_git_source_digest(self):
        for workspace_digest in ("clean", "sha256:" + "a" * 64):
            with self.subTest(workspace_digest=workspace_digest):
                gate, artifacts, manifest = self.prepare()
                manifest["source"]["workspaceDigest"] = workspace_digest
                with patch("tooling.acceptance.gates.agent.mobile_agent_journey._validate_runtime_identity"), \
                        patch("tooling.acceptance.gates.agent.mobile_agent_journey.MobileMessagingJourney.authenticate"):
                    result = gate.run_suite(artifacts, manifest)
                self.assertEqual(gate.suite_runtime_ledger.source_digest, COMMIT)
                self.assertEqual(gate.suite_runtime_ledger.fixture_epoch, manifest["runId"])
                self.assertEqual(result["source"]["workspaceDigest"], workspace_digest)
                self.assertEqual(gate.run_scenario.call_count, len(gate.scenario_ids))

    def test_invalid_git_source_fails_before_any_business_scenario(self):
        gate, artifacts, manifest = self.prepare()
        manifest["source"]["commit"] = "invalid-commit"
        with patch("tooling.acceptance.gates.agent.mobile_agent_journey._validate_runtime_identity"), \
                patch("tooling.acceptance.gates.agent.mobile_agent_journey.MobileMessagingJourney.authenticate"), \
                self.assertRaises(SuiteRuntimeError):
            gate.run_suite(artifacts, manifest)
        gate.run_scenario.assert_not_called()

    def test_repeated_suites_use_original_retained_actor_owner_without_random_import(self):
        for _ in range(2):
            gate, artifacts, manifest = self.prepare()
            with patch("tooling.acceptance.gates.agent.mobile_agent_journey._validate_runtime_identity"), \
                    patch("tooling.acceptance.gates.agent.mobile_agent_journey.MobileMessagingJourney.authenticate"):
                gate.run_suite(artifacts, manifest)
            self.assertEqual(
                [(call.args[0].client_id, call.args[1])
                 for call in gate._prepare_actor_identity.call_args_list],
                [("sim-ios", "alice"), ("sim-android", "bob")],
            )
            gate._prepare_search_actor_identity.assert_not_called()


if __name__ == "__main__":
    unittest.main()
