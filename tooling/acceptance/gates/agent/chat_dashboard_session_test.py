"""Dashboard restoration keeps independent cleanup and the retry transport."""

from __future__ import annotations

import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import Mock

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession


class DashboardRestorationTests(unittest.TestCase):
    def test_failed_grant_restore_still_restores_provider_and_keeps_retry_transport(self):
        session = ChatDashboardSession(SimpleNamespace())
        process = Mock()
        process.poll.return_value = None
        session.process = process
        session.restore_model_access = Mock(side_effect=[RuntimeError("grant conflict"), None])
        session.restore_live_providers = Mock()
        session.call = Mock()

        with self.assertRaisesRegex(Exception, "grant conflict"):
            session.stop()
        session.restore_live_providers.assert_called_once()
        self.assertIs(session.process, process)
        session.call.assert_not_called()
        process.terminate.assert_not_called()
        process.stdin.close.assert_not_called()

        process.wait.side_effect = lambda timeout: setattr(process.poll, "return_value", 0)
        session.stop()
        self.assertEqual(session.restore_model_access.call_count, 2)
        self.assertEqual(session.restore_live_providers.call_count, 2)
        session.call.assert_called_once_with("stop")
        self.assertIsNone(session.process)
        process.stdin.close.assert_called_once()
        process.stdout.close.assert_called_once()

    def test_both_restoration_failures_are_preserved(self):
        session = ChatDashboardSession(SimpleNamespace())
        session.process = Mock()
        session.restore_model_access = Mock(side_effect=RuntimeError("grant conflict"))
        session.restore_live_providers = Mock(side_effect=RuntimeError("provider conflict"))
        with self.assertRaisesRegex(Exception, "grant conflict.*provider conflict"):
            session.stop()
        self.assertIsNotNone(session.process)


class LiveProviderPreparationTests(unittest.TestCase):
    def session(self, *, configured=False):
        session = ChatDashboardSession(SimpleNamespace())
        provider = {
            "version": 7, "enabled": False, "base_url": "https://original.example",
            "models": [{"id": "original-model", "enabled": True}],
        }
        credential = {"configured": configured, "version": 2}

        def api(action, payload):
            if action == "provider/get":
                return {"provider": deepcopy(provider)}
            if action == "credential/status":
                return {"status": deepcopy(credential)}
            if action == "credential/set":
                self.assertEqual(payload, {"provider_id": "ark", "api_key": "fixture-key"})
                credential.update(configured=True, version=3)
                provider["version"] += 1
                return {}
            if action == "provider/update":
                self.assertEqual(payload["version"], provider["version"])
                provider.update({key: payload[key] for key in ("enabled", "base_url")})
                provider["version"] += 1
                return {}
            if action == "credential/delete":
                self.assertEqual(payload["version"], credential["version"])
                credential["configured"] = False
                return {}
            self.fail(f"Unexpected Dashboard operation: {action}")

        session.api = Mock(side_effect=api)
        return session, provider, credential

    def test_missing_credential_rereads_provider_revision_and_restores_owned_changes(self):
        session, provider, credential = self.session()
        original = deepcopy(provider)
        session.prepare_existing_live_provider("ark", "fixture-key", "https://live.example")
        self.assertEqual(session.api.call_args_list, [
            unittest.mock.call("provider/get", {"provider_id": "ark"}),
            unittest.mock.call("credential/status", {"provider_id": "ark"}),
            unittest.mock.call("credential/set", {"provider_id": "ark", "api_key": "fixture-key"}),
            unittest.mock.call("credential/status", {"provider_id": "ark"}),
            unittest.mock.call("provider/get", {"provider_id": "ark"}),
            unittest.mock.call("provider/update", {
                "provider_id": "ark", "version": 8,
                "enabled": True, "base_url": "https://live.example",
            }),
        ])
        self.assertEqual(provider["version"], 9)
        self.assertEqual(session.live_provider_fixtures["ark"], {
            "original": original, "credentialConfigured": False,
            "endpoint": "https://live.example", "temporaryCredentialVersion": 3,
        })
        session.restore_live_providers()
        self.assertEqual((provider["enabled"], provider["base_url"]),
                         (original["enabled"], original["base_url"]))
        self.assertFalse(credential["configured"])
        self.assertEqual(session.live_provider_fixtures, {})

    def test_existing_credential_is_preserved_and_provider_is_restored(self):
        session, provider, credential = self.session(configured=True)
        session.prepare_existing_live_provider("ark", "fixture-key", "https://live.example")
        session.restore_live_providers()
        actions = [call.args[0] for call in session.api.call_args_list]
        self.assertNotIn("credential/set", actions)
        self.assertNotIn("credential/delete", actions)
        self.assertTrue(credential["configured"])
        self.assertEqual(credential["version"], 2)
        self.assertFalse(provider["enabled"])
        self.assertEqual(provider["base_url"], "https://original.example")

    def test_foreign_credential_revision_is_not_deleted_and_retains_cleanup_ownership(self):
        session, _, credential = self.session()
        session.prepare_existing_live_provider("ark", "fixture-key", "https://live.example")
        credential["version"] = 4
        with self.assertRaisesRegex(Exception, "credential changed outside this Suite"):
            session.restore_live_providers()
        self.assertIn("ark", session.live_provider_fixtures)
        self.assertNotIn("credential/delete", [call.args[0] for call in session.api.call_args_list])


class PersonalProviderPolicyTests(unittest.TestCase):
    def session(self, *, enabled=False):
        session = ChatDashboardSession(SimpleNamespace())
        policy = {"personal_providers_enabled": enabled, "revision": "38",
                  "ai_user_access": {"all_actors": False, "actor_ptids": ["owned-actor"]}}

        def api(action, payload=None):
            if action == "policy/get":
                return {"policy": deepcopy(policy)}
            self.assertEqual(action, "policy/set")
            self.assertEqual(payload["revision"], policy["revision"])
            self.assertEqual(payload["ai_user_access"], policy["ai_user_access"])
            policy["personal_providers_enabled"] = payload["personal_providers_enabled"]
            policy["revision"] = str(int(policy["revision"]) + 1)
            return {"policy": deepcopy(policy)}

        session.api = Mock(side_effect=api)
        return session, policy

    def test_disabled_policy_is_restored_without_changing_ai_access(self):
        session, policy = self.session()
        session.prepare_personal_provider_policy()
        self.assertTrue(policy["personal_providers_enabled"])
        session.restore_personal_provider_policy()
        self.assertFalse(policy["personal_providers_enabled"])
        self.assertEqual(policy["ai_user_access"], {"all_actors": False, "actor_ptids": ["owned-actor"]})
        self.assertEqual(policy["revision"], "40")
        self.assertIsNone(session.personal_provider_policy_fixture)

    def test_already_enabled_policy_is_not_mutated_or_owned(self):
        session, policy = self.session(enabled=True)
        session.prepare_personal_provider_policy()
        session.restore_personal_provider_policy()
        self.assertEqual(policy["revision"], "38")
        self.assertEqual([call.args[0] for call in session.api.call_args_list], ["policy/get"])

    def test_uncertain_response_retains_the_original_policy_for_cleanup(self):
        session, policy = self.session()
        original_api = session.api.side_effect

        def lost_response(action, payload=None):
            result = original_api(action, payload)
            if action == "policy/set":
                raise RuntimeError("lost acknowledgement")
            return result

        session.api.side_effect = lost_response
        with self.assertRaisesRegex(RuntimeError, "lost acknowledgement"):
            session.prepare_personal_provider_policy()
        session.api.side_effect = original_api
        session.restore_personal_provider_policy()
        self.assertFalse(policy["personal_providers_enabled"])

    def test_foreign_policy_revision_and_owned_connection_prevent_restore(self):
        session, policy = self.session()
        session.prepare_personal_provider_policy()
        session.runner.first_turn_provider_fixture = "owned-connection"
        with self.assertRaisesRegex(Exception, "must be removed"):
            session.restore_personal_provider_policy()
        session.runner.first_turn_provider_fixture = None
        policy["revision"] = "40"
        with self.assertRaisesRegex(Exception, "changed outside this Suite"):
            session.restore_personal_provider_policy()
        self.assertIsNotNone(session.personal_provider_policy_fixture)
        self.assertTrue(policy["personal_providers_enabled"])


if __name__ == "__main__":
    unittest.main()
