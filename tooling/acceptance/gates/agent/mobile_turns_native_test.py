"""Regressions for real-model preparation after the original Suite reset."""
from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.agent.mobile_turns_native import MobileAgentTurnsGate

MODULE = "tooling.acceptance.gates.agent.mobile_turns_native"
VENDOR = "https://vendor.example/api/v3"


class MobileProviderPreparationTests(unittest.TestCase):
    def prepare(self, *, configured=False, key="fixture-key", endpoint=VENDOR):
        profile = {
            "PT_AGENT_PROVIDER_ID": "ark",
            "PT_AGENT_DEFAULT_MODEL_ID": "original-model",
            "PT_AGENT_PROVIDER_BASE_URL": endpoint,
            "PT_AGENT_PROVIDER_API_KEY": key,
        }
        gate = MobileAgentTurnsGate()
        actors = {
            client: SimpleNamespace(station_url="http://192.0.2.10:18280", ptid=ptid)
            for client, ptid in (("sim-ios", "ptid:alice"), ("sim-android", "ptid:bob"))
        }
        gate._load_actors = MagicMock(return_value=actors)
        gate.suite_runtime_ledger = MagicMock()
        gate.click = MagicMock()
        gate.ready = MagicMock()
        gate.snapshot = MagicMock(return_value={
            "models": [{"providerId": "ark", "id": "original-model", "enabled": True}],
        })
        self.dashboard = MagicMock()
        provider = {
            "runtime_kind": "http", "enabled": configured,
            "base_url": VENDOR if configured else "https://catalog.example/api/v3",
        }
        credential = {"configured": configured}
        events = []

        def api(route, body):
            events.append(route)
            return {"provider": provider} if route == "provider/get" else {"status": credential}

        def original_prepare(provider_id, supplied_key, vendor):
            events.append("original-provider-prepare")
            self.assertEqual((provider_id, supplied_key, vendor), ("ark", key, endpoint))
            provider.update(enabled=True, base_url=vendor)
            credential["configured"] = True

        self.dashboard.api.side_effect = api
        self.dashboard.prepare_existing_live_provider.side_effect = original_prepare
        artifacts = MagicMock()
        sessions = {client: MagicMock() for client in actors}
        with patch(f"{MODULE}.resolve_machine_profile_environment",
                   return_value=("one-slave", Path("/profile"), 21, profile)), \
                patch(f"{MODULE}.ChatDashboardSession", return_value=self.dashboard), \
                patch(f"{MODULE}.MobileAgentMaterialJourney"), \
                patch(f"{MODULE}.MobileAgentArtifactJourney"):
            gate.prepare_suite(artifacts, {"source": {"commit": "a" * 40}}, sessions)
        return artifacts, events

    def test_reset_provider_is_prepared_before_configured_model_check(self):
        artifacts, events = self.prepare()
        self.dashboard.prepare_existing_live_provider.assert_called_once_with(
            "ark", "fixture-key", VENDOR,
        )
        self.assertLess(events.index("original-provider-prepare"), events.index("credential/status"))
        self.dashboard.grant_existing_model.assert_called_once_with(
            "ark", "original-model", actor_ptids=("ptid:alice", "ptid:bob"),
        )
        self.assertNotIn("fixture-key", repr(artifacts.write_json.call_args_list))

    def test_existing_configured_vendor_does_not_require_a_local_key(self):
        self.prepare(configured=True, key="")
        self.dashboard.prepare_existing_live_provider.assert_not_called()
        self.dashboard.grant_existing_model.assert_called_once()

    def test_missing_key_and_unconfigured_vendor_still_refuses_model_proof(self):
        with self.assertRaisesRegex(GateError, "no configured real model"):
            self.prepare(configured=False, key="")
        self.dashboard.prepare_existing_live_provider.assert_not_called()
        self.dashboard.grant_existing_model.assert_not_called()

    def test_invalid_profile_endpoint_does_not_prepare_secret(self):
        for endpoint in (
            "", "http://vendor.example", "https://localhost/api/v3",
            "https://127.0.0.1/api/v3", "https://[::1]/api/v3",
            "https://user:pass@vendor.example",
        ):
            with self.subTest(endpoint=endpoint), self.assertRaises(GateError):
                self.prepare(endpoint=endpoint)
            self.dashboard.prepare_existing_live_provider.assert_not_called()
            self.dashboard.grant_existing_model.assert_not_called()


if __name__ == "__main__":
    unittest.main()
