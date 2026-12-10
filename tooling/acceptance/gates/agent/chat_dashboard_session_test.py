"""Dashboard restoration keeps independent cleanup and the retry transport."""

from __future__ import annotations

import unittest
import io
import json
import os
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession


class DashboardTransportTests(unittest.TestCase):
    def session(self):
        read_fd, write_fd = os.pipe()
        output = os.fdopen(read_fd, "rb", buffering=0)
        self.addCleanup(output.close)
        self.addCleanup(os.close, write_fd)
        requests = []
        responder = [None]

        class Input(io.StringIO):
            def write(inner, value):
                request = json.loads(value)
                requests.append(request)
                if responder[0] is not None:
                    response = responder[0](request)
                    os.write(write_fd, json.dumps(response).encode() + b"\n")
                return super().write(value)

        session = ChatDashboardSession(SimpleNamespace(screenshots={}))
        session.process = SimpleNamespace(stdin=Input(), stdout=output)
        return session, write_fd, requests, responder

    def test_timeout_refuses_cleanup_dispatch_until_original_response_is_drained(self):
        session, _, requests, _ = self.session()
        original = {"revision": "7", "grants": []}
        session.model_access_fixtures["provider"] = {"original": original}
        with patch("tooling.acceptance.gates.agent.chat_dashboard_session.CALL_TIMEOUT_SECONDS", 0.002):
            with self.assertRaisesRegex(Exception, "response is pending"):
                session.call("mutation")
        with self.assertRaisesRegex(Exception, "further dispatch is refused"):
            session.call("cleanup-native-cli")
        self.assertEqual([request["action"] for request in requests], ["mutation"])
        self.assertIs(session.model_access_fixtures["provider"]["original"], original)
        self.assertEqual(session.pending_request, {"requestId": 1, "action": "mutation"})

    def test_late_success_cannot_be_credited_to_failed_cleanup(self):
        session, write_fd, requests, responder = self.session()
        with patch("tooling.acceptance.gates.agent.chat_dashboard_session.CALL_TIMEOUT_SECONDS", 0.002):
            with self.assertRaises(Exception):
                session.call("mutation")
        os.write(write_fd, b'{"requestId":1,"ok":true,"value":{"created":true}}\n')
        responder[0] = lambda request: {
            "requestId": request["requestId"], "ok": False, "error": "cleanup conflict",
        }
        with self.assertRaisesRegex(Exception, "cleanup conflict"):
            session.call("cleanup-native-cli")
        self.assertEqual([request["requestId"] for request in requests], [1, 2])
        self.assertEqual(session.late_responses, [{
            "requestId": 1, "action": "mutation", "ok": True, "error": None,
        }])
        self.assertIsNone(session.pending_request)

    def test_partial_response_keeps_original_deadline_and_bytes(self):
        session, write_fd, requests, responder = self.session()
        os.write(write_fd, b'{"requestId":1,"ok":')
        with patch("tooling.acceptance.gates.agent.chat_dashboard_session.CALL_TIMEOUT_SECONDS", 0.002):
            with self.assertRaisesRegex(Exception, "response is pending"):
                session.call("mutation")
        self.assertEqual(session.response_buffer, b'{"requestId":1,"ok":')
        os.write(write_fd, b'true,"value":null}\n')
        responder[0] = lambda request: {
            "requestId": request["requestId"], "ok": True, "value": {"cleaned": True},
        }
        self.assertEqual(session.call("cleanup"), {"cleaned": True})
        self.assertEqual(len(requests), 2)
        self.assertEqual(session.response_buffer, b"")

    def test_foreign_response_quarantines_transport_before_further_mutation(self):
        session, _, requests, responder = self.session()
        responder[0] = lambda request: {"requestId": request["requestId"] + 1, "ok": True}
        with self.assertRaisesRegex(Exception, "identity differs"):
            session.call("mutation")
        with self.assertRaisesRegex(Exception, "quarantined"):
            session.call("cleanup")
        self.assertEqual(len(requests), 1)
        self.assertIsNotNone(session.pending_request)

    def test_failed_cleanup_reply_preserves_fixture_and_transport_for_retry(self):
        session, _, requests, responder = self.session()
        session.native_cli_prepared = True
        responder[0] = lambda request: {
            "requestId": request["requestId"], "ok": False, "error": "cleanup conflict",
        }
        original_process = session.process
        with self.assertRaisesRegex(Exception, "cleanup conflict"):
            session.stop()
        self.assertIs(session.process, original_process)
        self.assertTrue(session.native_cli_prepared)
        self.assertFalse(session.process.stdin.closed)
        self.assertEqual([request["action"] for request in requests], ["cleanup-native-cli"])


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


class MultiActorModelAccessTests(unittest.TestCase):
    def test_two_native_actors_share_one_owned_grant_revision_and_restore(self):
        session = ChatDashboardSession(SimpleNamespace())
        original_grant = {"actor_ptid": "ptid:alice", "model_id": "live",
                          "all_actors": False, "all_models": False}
        original = {"provider_id": "ark", "revision": "8", "grants": [original_grant]}
        access = deepcopy(original)

        def api(route, body):
            if route == "provider/get":
                return {"provider": {"enabled": True, "models": [{"id": "live", "enabled": True}]}}
            if route == "credential/status":
                return {"status": {"configured": True}}
            if route == "access/get":
                return {"access": deepcopy(access)}
            self.assertEqual(route, "access/set")
            self.assertEqual(body["revision"], access["revision"])
            access["grants"] = deepcopy(body["grants"])
            access["revision"] = str(int(access["revision"]) + 1)
            return {}

        session.api = Mock(side_effect=api)
        session.grant_existing_model("ark", "live", actor_ptids=("ptid:alice", "ptid:bob"))
        self.assertEqual(access["revision"], "9")
        self.assertEqual([row["actor_ptid"] for row in access["grants"]], ["ptid:alice", "ptid:bob"])
        self.assertTrue(all(not row["all_actors"] and not row["all_models"] for row in access["grants"]))
        session.restore_model_access()
        self.assertEqual(access["grants"], original["grants"])
        self.assertEqual(access["revision"], "10")
        self.assertEqual(session.model_access_fixtures, {})

    def test_duplicate_or_empty_actors_fail_before_reading_or_mutating_provider(self):
        for actors in ((), ("",), ("ptid:alice", "ptid:alice")):
            with self.subTest(actors=actors):
                session = ChatDashboardSession(SimpleNamespace())
                session.api = Mock()
                with self.assertRaisesRegex(Exception, "distinct explicit actors"):
                    session.grant_existing_model("ark", "live", actor_ptids=actors)
                session.api.assert_not_called()


class ModelGrantReuseTests(unittest.TestCase):
    def session(self):
        session = ChatDashboardSession(SimpleNamespace(actor_ptid="suite-actor"))
        provider = {
            "enabled": True,
            "models": [{"id": name, "enabled": True} for name in ("model", "other-model")],
        }
        access = {
            "provider_id": "provider", "revision": "7",
            "grants": [{
                "actor_ptid": "original-actor", "all_actors": False,
                "model_id": "model", "all_models": False,
            }],
        }

        def api(action, payload):
            if action == "provider/get":
                return {"provider": deepcopy(provider)}
            if action == "credential/status":
                return {"status": {"configured": True}}
            if action == "access/get":
                return {"access": deepcopy(access)}
            self.assertEqual(action, "access/set")
            self.assertEqual(payload["revision"], access["revision"])
            access["grants"] = deepcopy(payload["grants"])
            access["revision"] = str(int(access["revision"]) + 1)
            return {}

        session.api = Mock(side_effect=api)
        return session, access

    def test_repeated_actor_model_grant_reuses_one_mutation_and_one_restore_owner(self):
        session, access = self.session()
        original = deepcopy(access)
        session.grant_existing_model("provider", "model")
        fixture = session.model_access_fixtures["provider"]
        # Server ordering is not a change to the original access authority.
        access["grants"].reverse()
        session.grant_existing_model("provider", "model")
        self.assertIs(session.model_access_fixtures["provider"], fixture)
        self.assertEqual(access["revision"], "8")
        self.assertEqual(sum(call.args[0] == "access/set"
                             for call in session.api.call_args_list), 1)
        session.restore_model_access()
        self.assertEqual(access["grants"], original["grants"])
        self.assertEqual(access["revision"], "9")
        self.assertEqual(session.model_access_fixtures, {})

    def test_foreign_revision_grant_actor_or_model_refuses_reuse_without_mutation(self):
        for change in ("revision", "grants", "actor", "model"):
            with self.subTest(change=change):
                session, access = self.session()
                session.grant_existing_model("provider", "model")
                fixture = session.model_access_fixtures["provider"]
                if change == "revision":
                    access["revision"] = "9"
                elif change == "grants":
                    access["grants"] = access["grants"][:1]
                elif change == "actor":
                    session.runner.actor_ptid = "other-actor"
                requested = "other-model" if change == "model" else "model"
                with self.assertRaisesRegex(Exception, "grant reuse refused"):
                    session.grant_existing_model("provider", requested)
                self.assertIs(session.model_access_fixtures["provider"], fixture)
                self.assertEqual(sum(call.args[0] == "access/set"
                                     for call in session.api.call_args_list), 1)

    def test_lost_grant_acknowledgement_reuses_observed_mutation_and_restores_it(self):
        session, access = self.session()
        original = deepcopy(access)
        original_api = session.api.side_effect

        def lost_response(action, payload):
            result = original_api(action, payload)
            if action == "access/set":
                raise RuntimeError("lost acknowledgement")
            return result

        session.api.side_effect = lost_response
        with self.assertRaisesRegex(RuntimeError, "lost acknowledgement"):
            session.grant_existing_model("provider", "model")
        session.api.side_effect = original_api
        session.grant_existing_model("provider", "model")
        self.assertEqual(access["revision"], "8")
        session.restore_model_access()
        self.assertEqual(access["grants"], original["grants"])
        self.assertEqual(session.model_access_fixtures, {})


if __name__ == "__main__":
    unittest.main()
