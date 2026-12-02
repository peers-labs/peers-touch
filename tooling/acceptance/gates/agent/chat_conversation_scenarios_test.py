from __future__ import annotations

import copy
import ast
import hashlib
import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from tooling.acceptance.drivers.native import NativeKey, NativeModifier
from tooling.acceptance.gates.agent.chat_conversation_scenarios import (
    clarification,
    enter_clarification_answer,
    send_stop,
    _open_follow_up_artifact,
    _prepare_follow_up_artifact,
)
from tooling.acceptance.gates.agent import chat_conversation_scenarios as scenarios
from tooling.acceptance.gates.agent.governed_tool_development import _ProviderFixtureServer
from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
from tooling.acceptance.gates.agent.native_agent_runner import JourneyError
from tooling.acceptance.gates.agent.clarification_restore_journey import (
    remove_owned_failed_fixture,
)


ROOT = Path(__file__).resolve().parents[4]
SCENARIOS = (
    ROOT / "tooling/acceptance/gates/agent/chat_conversation_scenarios.py"
)


class ToolRecoveryOracleTest(unittest.TestCase):
    def setUp(self) -> None:
        self.model = {"providerId": "ark", "modelId": "approved-endpoint"}
        attempt = {"attemptId": "original-attempt", "turnId": "original-turn",
                   "runtimeSnapshot": dict(self.model)}
        tool = {"toolCallId": "original-call", "toolName": "skills_list",
                "toolBatchId": "original-batch", "status": 2}
        self.before = {"diagnostics": {"replay": {
            "turnId": "original-turn", "conversationId": "original-topic",
            "attempts": [attempt], "toolCalls": [tool],
        }}}
        recovery = {"sourceAttemptId": "original-attempt", "toolBatchId": "original-batch",
                    "decisionId": "original-decision",
                    "deniedTools": [{"toolCallId": "original-call"}],
                    "feedbackMessageIds": ["original-feedback"]}
        replay = copy.deepcopy(self.before["diagnostics"]["replay"])
        replay["toolCalls"][0].update(status=4, decisionId="original-decision")
        replay["attempts"].append({
            "attemptId": "recovery-attempt", "turnId": "original-turn",
            "runtimeSnapshot": {**self.model, "toolApprovalRecovery": recovery},
        })
        self.feedback_content = (
            "[skills_list] Tool execution denied by the user. "
            "Continue answering without this tool; do not invoke it again in this attempt."
        )
        replay["messages"] = [{
            "messageId": "original-feedback", "role": 4,
            "contentHash": hashlib.sha256(self.feedback_content.encode()).hexdigest(),
        }]
        self.evidence = {"diagnostics": {"replay": replay}, "trace": {"entry": {
            "turn": {"turn_id": "original-turn", "final_response": "Continued answer"},
        }}}
        self.readback = {"messages": [
            {"messageId": "user", "role": "user", "content": "Original prompt"},
            {"messageId": "original-feedback", "role": "tool",
             "content": self.feedback_content},
            {"messageId": "assistant", "role": "assistant", "turnId": "original-turn",
             "content": "Continued answer"},
        ]}

    def verify(self):
        return scenarios.assert_tool_recovery(
            self.before, self.evidence, self.readback, self.model,
            "Original prompt", "Unsent draft",
        )

    def test_accepts_original_denial_and_one_successor(self) -> None:
        self.assertEqual(self.verify()["toolCallId"], "original-call")

    def test_feedback_is_durable_outside_the_display_branch(self) -> None:
        self.readback["messages"].pop(1)
        result = self.verify()
        self.assertEqual(result["feedbackFact"],
                         self.evidence["diagnostics"]["replay"]["messages"][0])
        self.assertEqual(result["feedbackContent"], self.feedback_content)

    def test_accepts_protobuf_zero_counters_and_rejects_nonzero_or_invalid_counters(self) -> None:
        tool = self.evidence["diagnostics"]["replay"]["toolCalls"][0]
        tool.update(dispatchSequence="0", executionAttemptCount=0)
        self.assertEqual(self.verify()["toolCallId"], "original-call")
        for field in ("dispatchSequence", "executionAttemptCount"):
            original = tool[field]
            for value in (1, "1", -1, "invalid"):
                with self.subTest(field=field, value=value):
                    tool[field] = value
                    with self.assertRaisesRegex(JourneyError, "execution or successful receipt"):
                        self.verify()
            tool[field] = original

    def test_rejects_old_interruption_without_a_successor(self) -> None:
        self.evidence["diagnostics"]["replay"]["attempts"].pop()
        with self.assertRaisesRegex(JourneyError, "exactly one successor"):
            self.verify()

    def test_rejects_execution_and_reproposal(self) -> None:
        for field in ("resultId", "executionClaimId", "sideEffectReceiptId",
                      "dispatchSequence", "executionAttemptCount", "stationReceiptStatus"):
            with self.subTest(field=field):
                tool = self.evidence["diagnostics"]["replay"]["toolCalls"][0]
                tool[field] = 1
                with self.assertRaisesRegex(JourneyError, "execution or successful receipt"):
                    self.verify()
                del tool[field]
        self.evidence["diagnostics"]["replay"]["toolCalls"].append(
            {"toolCallId": "reproposed-call", "status": 2},
        )
        with self.assertRaisesRegex(JourneyError, "proposed again"):
            self.verify()

    def test_rejects_missing_feedback_and_hidden_draft(self) -> None:
        fact = self.evidence["diagnostics"]["replay"]["messages"][0]
        fact["messageId"] = "unrelated-feedback"
        with self.assertRaisesRegex(JourneyError, "denial feedback"):
            self.verify()
        fact["messageId"] = "original-feedback"
        self.readback["messages"].append(
            {"messageId": "hidden-input", "role": "user", "content": "Unsent draft"},
        )
        with self.assertRaisesRegex(JourneyError, "hidden user input"):
            self.verify()

    def test_rejects_wrong_feedback_role_hash_or_missing_fact(self) -> None:
        replay = self.evidence["diagnostics"]["replay"]
        original = copy.deepcopy(replay["messages"])
        for changed in ([], [{**original[0], "role": 3}],
                        [{**original[0], "contentHash": "unrelated-content"}]):
            with self.subTest(messages=changed):
                replay["messages"] = changed
                with self.assertRaisesRegex(JourneyError, "denial feedback"):
                    self.verify()

    def test_fixture_accepts_denial_after_tool_definition_removal(self) -> None:
        server = _ProviderFixtureServer(
            tool_name="skills_list", tool_arguments={}, expected_tool_result="",
            api_key="test-only-secret", terminal_content="Original continuation",
        )
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        connection = http.client.HTTPConnection(*server.server_address, timeout=5)
        try:
            payload = {"stream": True, "model": "fixture", "tools": [], "messages": [
                {"role": "user", "content": "Original prompt"},
                {"role": "tool", "tool_call_id": "original-call",
                 "content": "Tool execution denied by the user."},
            ]}
            connection.request("POST", "/v1/chat/completions", json.dumps(payload), {
                "Authorization": "Bearer test-only-secret", "Content-Type": "application/json",
            })
            response = connection.getresponse()
            self.assertEqual(response.status, 200)
            self.assertIn(b"Original continuation", response.read())
        finally:
            connection.close()
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


class RecoveryProviderInputTest(unittest.TestCase):
    def setUp(self) -> None:
        self.recovery = {"toolCallId": "original-call", "feedbackContent": "Original denial"}
        self.request = {
            "hasToolResult": True, "followUpRequest": False, "toolNames": [],
            "lastUserContentSha256": hashlib.sha256(b"Original prompt").hexdigest(),
            "inputMessages": [
                {"role": "user", "content": "Original prompt"},
                {"role": "tool", "tool_call_id": "original-call", "content": "Original denial"},
            ],
        }

    def verify(self, requests):
        scenarios.assert_recovery_provider_input(
            requests, self.recovery, "skills_list", "Original prompt", "Unsent draft",
        )

    def test_auxiliary_review_with_original_tool_history_is_not_recovery_dispatch(self):
        review = {**self.request,
                  "lastUserContentSha256": hashlib.sha256(b"Review this conversation").hexdigest()}
        self.verify([self.request, review])

    def test_duplicate_primary_dispatch_or_missing_original_request_is_rejected(self):
        for requests in ([self.request, self.request], []):
            with self.subTest(requests=requests):
                with self.assertRaisesRegex(JourneyError, "repeated dispatch"):
                    self.verify(requests)

    def test_original_call_feedback_tool_definition_and_draft_remain_strict(self):
        for changes, error in (
            ({"toolNames": ["skills_list"]}, "denied tool definition"),
            ({"inputMessages": []}, "original call"),
            ({"inputMessages": self.request["inputMessages"]
              + [{"role": "user", "content": "Unsent draft"}]}, "unsent approval draft"),
            ({"lastUserContentSha256": "foreign-request"}, "repeated dispatch"),
        ):
            with self.subTest(changes=changes):
                with self.assertRaisesRegex(JourneyError, error):
                    self.verify([{**self.request, **changes}])


class LiveProviderRestorationTest(unittest.TestCase):
    def owner(self, *, configured=False, provider_version=7):
        owner = ChatDashboardSession(mock.Mock())
        state = {"version": provider_version, "enabled": False, "base_url": "https://original.example",
                 "models": [{"id": "original-model", "version": 3}]}
        credential = configured
        credential_version = 1 if configured else 0

        def api(route, body):
            nonlocal credential, credential_version
            if route == "provider/get":
                return {"provider": copy.deepcopy(state)}
            if route == "credential/status":
                return {"status": {"configured": credential, "version": credential_version}}
            if route == "credential/set":
                credential = True
                credential_version += 1
            elif route == "provider/delete":
                self.assertEqual(body["version"], state["version"])
                self.assertFalse(credential)
                state["version"] = 0
                return {}
            elif route in {"provider/update", "credential/delete"}:
                if route == "credential/delete":
                    self.assertEqual(body["version"], credential_version)
                    self.assertNotEqual(credential_version, state["version"])
                    credential = False
                else:
                    self.assertEqual(body["version"], state["version"])
                    state.update(enabled=body["enabled"], base_url=body["base_url"])
            else:
                self.fail(route)
            state["version"] += 1
            return {}

        owner.api = mock.Mock(side_effect=api)
        return owner, state

    def test_restore_original_fields_and_remove_only_temporary_key(self):
        owner, state = self.owner()
        owner.prepare_existing_live_provider("ark", "private-live-key", "https://live.example")
        self.assertNotIn("private-live-key", json.dumps(owner.live_provider_fixtures))
        owner.restore_live_providers()
        self.assertFalse(state["enabled"])
        self.assertEqual(state["base_url"], "https://original.example")
        self.assertFalse(owner.api("credential/status", {"provider_id": "ark"})["status"]["configured"])
        self.assertEqual(owner.live_provider_fixtures, {})

    def test_existing_credential_is_not_overwritten_or_deleted(self):
        owner, _state = self.owner(configured=True)
        owner.prepare_existing_live_provider("ark", "unused-private-key", "https://live.example")
        owner.restore_live_providers()
        self.assertFalse(any(call.args[0] in {"credential/set", "credential/delete"}
                             for call in owner.api.call_args_list))

    def test_catalog_entry_returns_to_unmaterialized_state(self):
        owner, state = self.owner(provider_version=0)
        owner.prepare_existing_live_provider("ark", "private-live-key", "https://live.example")
        owner.restore_live_providers()
        self.assertEqual(state["version"], 0)
        self.assertFalse(owner.live_provider_fixtures)

    def test_external_model_change_prevents_restoration(self):
        owner, state = self.owner()
        owner.prepare_existing_live_provider("ark", "private-live-key", "https://live.example")
        state["models"][0]["version"] += 1
        with self.assertRaisesRegex(JourneyError, "models changed outside"):
            owner.restore_live_providers()


class ChatConversationScenariosTest(unittest.TestCase):
    def test_clarification_reuses_the_authorized_shared_fixture_model(self) -> None:
        runner = mock.Mock()
        runner.cli_provider_fixture = {"providerId": "original-shared-provider"}
        server = SimpleNamespace(request_lock=threading.Lock())
        runner.minimum_provider_fixture.server = server
        runner.runtime_manifest = {"runId": "shared-model"}
        runner.invoke_readback_command.side_effect = JourneyError(
            "personal provider management is disabled by Station policy",
        )
        scenarios.configure_clarification_fixture(runner, "original-suite-agent")
        runner.invoke_readback_command.assert_not_called()
        self.assertFalse(server.terminal_only)
        self.assertEqual(server.tool_name, "ask_user")
        self.assertEqual(server.expected_tool_result, "Own destination")
        self.assertEqual(runner.harness.call_args_list, [
            mock.call("prepareChatSuiteToolApproval", {
                "agentId": "original-suite-agent", "toolName": "ask_user",
            }),
            mock.call("reconcileChatSuiteModelProjection"),
        ])

    def test_conversation_suite_never_mutates_shared_models_through_personal_api(self) -> None:
        tree = ast.parse((ROOT / "tooling/acceptance/gates/agent/chat_native_suite.py").read_text())
        personal_writes = [
            call.args[0].value
            for call in ast.walk(tree)
            if isinstance(call, ast.Call)
            and isinstance(call.func, ast.Attribute)
            and call.func.attr == "invoke_readback_command"
            and call.args
            and isinstance(call.args[0], ast.Constant)
            and call.args[0].value in {"model_update", "model_create", "provider_update", "provider_create"}
        ]
        self.assertEqual(personal_writes, [])

    def test_retry_preserves_the_next_draft_after_delayed_station_admission(self) -> None:
        runner = mock.Mock()
        server = SimpleNamespace(request_lock=threading.Lock(), response_gate=None)
        runner.minimum_provider_fixture.server = server
        runner.runtime_manifest = {"runId": "recovery-test"}
        composer = mock.Mock()
        value = ""

        def type_text(text):
            nonlocal value
            value += text

        def observed_wait(predicate, description, **kwargs):
            nonlocal value
            if description == "Station admission cleared the submitted draft":
                self.assertFalse(server.response_gate.is_set())
                self.assertEqual(value, "Recover request recovery-test.")
                value = ""
            result = predicate()
            if not result:
                raise JourneyError(description)
            return result

        def visible(selector, description):
            if "error-type" in selector:
                self.assertIsNotNone(server.response_gate)
                self.assertTrue(server.response_gate.is_set())
                self.assertEqual(value, "Draft retained after network failure")
            return {"text": "Provider failure"}

        composer.send_keys.side_effect = type_text
        composer.get_attribute.side_effect = lambda attribute: value
        runner.driver.find_element.return_value = composer
        runner.wait_visible_element.side_effect = visible
        runner.runtime_snapshot.return_value = {"currentSessionKey": "original-topic"}
        runner.conversation_readback.return_value = {
            "messages": [{"errorJson": "{}"}],
            "content": "Recovered network recovery-test",
        }
        runner.driver.execute_script.return_value = "Recovered network recovery-test"
        with mock.patch.object(scenarios, "select_model"), mock.patch.object(
            scenarios, "wait_until", side_effect=observed_wait,
        ):
            result = scenarios.retry(runner, "original-agent", {})
        self.assertEqual(value, "Draft retained after network failure")
        self.assertEqual(result["recovered"], "Recovered network recovery-test")
        self.assertIsNone(server.response_gate)
        self.assertFalse(server.disconnect_requests)

    def test_message_menu_targets_the_original_assistant_turn_and_requires_open_menu(self) -> None:
        runner = mock.Mock()
        selector = (
            '[data-pt-agent-message="assistant"][data-pt-agent-turn-id="original-turn"] '
            '[data-pt-message-actions-more]'
        )

        def click(selected, description):
            if selected != selector:
                raise JourneyError("hidden user message toolbar was selected")

        runner.click_visible.side_effect = click
        opened = {"selector": '[role="menu"]', "text": "Regenerate"}
        runner.wait_visible_element.return_value = opened
        self.assertIs(
            scenarios._open_follow_up_message_menu(runner, {"record": {"turnId": "original-turn"}}),
            opened,
        )
        runner.click_visible.assert_called_once_with(selector, "ordinary message menu")
        runner.wait_visible_element.assert_called_once_with(
            '[role="menu"]', "opened ordinary message menu",
        )

    def test_message_menu_rejects_absent_turn_and_failed_open_without_another_target(self) -> None:
        runner = mock.Mock()
        for turn_id in (None, "", 42):
            with self.subTest(turn_id=turn_id), self.assertRaisesRegex(
                JourneyError, "original Turn",
            ):
                scenarios._open_follow_up_message_menu(runner, {"record": {"turnId": turn_id}})
        runner.click_visible.assert_not_called()
        runner.wait_visible_element.side_effect = JourneyError("original menu stayed closed")
        with self.assertRaisesRegex(JourneyError, "original menu stayed closed"):
            scenarios._open_follow_up_message_menu(runner, {"record": {"turnId": "original-turn"}})
        self.assertEqual(runner.click_visible.call_count, 1)

    def test_follow_up_prepares_real_write_on_existing_suite_agent(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            runner = mock.MagicMock()
            runner.run_root = Path(directory)
            server = SimpleNamespace(request_lock=threading.Lock(), selected_tool_name="old")
            runner.minimum_provider_fixture.server = server
            runner.harness.return_value = [
                {"capabilityId": capability, "approvalPolicy": 3,
                 "agentId": "owned-agent", "enabled": True}
                for capability in ("filesystem.read", "filesystem.write")
            ]
            with mock.patch.object(scenarios, "_stage_workspace",
                                   return_value=Path("/native/owned/workspace")), \
                    mock.patch.object(scenarios, "select_artifact_workspace") as select:
                path = _prepare_follow_up_artifact(
                    runner, "owned-agent", "print('original')\n", "Written original", ["Explain"],
                )
            self.assertEqual(path, Path("/native/owned/workspace/conversation.py"))
            self.assertEqual(server.tool_arguments, {"path": "conversation.py", "content": "print('original')\n"})
            self.assertEqual(server.tool_name, "local_file_write")
            self.assertEqual(server.expected_tool_result, "after_hash")
            self.assertFalse(server.terminal_only)
            self.assertEqual(server.selected_tool_name, "")
            select.assert_called_once()
            runner.harness.assert_called_once_with(
                "prepareWorkspaceArtifactFixture", {"agentId": "owned-agent"},
            )
            runner.login.assert_not_called()
            runner.navigate_and_configure.assert_not_called()

    def test_follow_up_file_proof_rejects_foreign_bytes_receipts_and_artifacts(self) -> None:
        body = "print('original')\n"
        digest = hashlib.sha256(body.encode()).hexdigest()
        receipt = {
            "toolName": "local_file_write", "toolCallId": "write",
            "status": 7, "executionOwner": 2, "sideEffectReceiptId": "receipt",
            "targetDeviceId": "owned-device",
            "result": json.dumps({"output": {
                "path": "wks-owned/conversation.py", "after_hash": digest,
            }}),
        }
        record = {
            "artifactId": "original-artifact", "turnId": "original-turn", "toolCallId": "write",
            "name": "conversation.py", "sha256": digest, "size": len(body.encode()),
            "locator": {"clientDeviceId": "owned-device"},
        }
        cases = {
            "success": {},
            "workspace bytes": {"native": b"foreign"},
            "receipt hash": {"receipt": {"result": json.dumps({"output": {
                "path": "wks-owned/conversation.py", "after_hash": "foreign",
            }})}},
            "foreign turn": {"artifact": {"turnId": "foreign"}},
            "foreign tool": {"artifact": {"toolCallId": "foreign"}},
            "foreign device": {"artifact": {"locator": {"clientDeviceId": "foreign"}}},
            "foreign file hash": {"artifact": {"sha256": "foreign"}},
            "truncated original": {"displayed": body[:-2].encode()},
        }
        for name, changed in cases.items():
            with self.subTest(name=name):
                runner = mock.MagicMock()
                runner.station_readback = {}
                runner.runtime_snapshot.return_value = {"currentSessionKey": "original-topic"}
                runner.harness.return_value = {"diagnostics": {"replay": {
                    "toolCalls": [{**receipt, **changed.get("receipt", {})}],
                }}}
                with mock.patch.object(scenarios, "_native_file_bytes",
                                       return_value=changed.get("native", body.encode())), \
                        mock.patch.object(scenarios, "_artifact_rows",
                                          return_value=[{**record, **changed.get("artifact", {})}]), \
                        mock.patch.object(scenarios, "_reveal_artifact_element"), \
                        mock.patch.object(scenarios, "_read_artifact_original",
                                          return_value=changed.get("displayed", body.encode())), \
                        mock.patch.object(scenarios, "wait_until", side_effect=lambda check, _: check()):
                    args = (
                        runner, {"messages": [{
                            "role": "assistant", "content": "Written original", "turnId": "original-turn",
                        }]}, Path("/native/owned/conversation.py"), body, "Written original",
                    )
                    if name == "success":
                        result = _open_follow_up_artifact(*args)
                        self.assertEqual(result["original"], body)
                        runner.click_visible.assert_called_once_with(
                            '[data-pt-agent-turn-artifact-open="original-artifact"]',
                            "open generated conversation file",
                        )
                    else:
                        with self.assertRaises(JourneyError):
                            _open_follow_up_artifact(*args)
                        if name != "truncated original":
                            runner.click_visible.assert_not_called()

    def test_send_stop_setup_failure_releases_the_upstream_hold(self) -> None:
        runner = mock.MagicMock()
        runner.runtime_manifest = {"runId": "setup-failure"}
        runner.select_agent_chat.side_effect = RuntimeError("Topic unavailable")
        with self.assertRaisesRegex(RuntimeError, "Topic unavailable"):
            send_stop(runner, "agent", {})
        self.assertIsNone(runner.minimum_provider_fixture.server.response_gate)

    def test_send_stop_failure_retains_original_station_and_provider_observations(self) -> None:
        runner = mock.MagicMock()
        runner.runtime_manifest = {"runId": "failed-original-turn"}
        runner.station_readback = {}
        runner.select_agent_chat.side_effect = JourneyError("original provider failure")
        snapshot = {"operation": {
            "turnId": "original-turn", "conversationId": "original-topic", "runState": "failed",
        }}
        runner.runtime_snapshot.return_value = snapshot
        requests = [{"model": "original-model", "authorizationPresent": True}]
        runner.minimum_provider_fixture.snapshot.return_value = requests
        replay = {"terminalReason": "original provider failure", "providerCalls": [{"status": 504}]}
        foundation = {
            "diagnostics": {"replay": replay},
            "trace": {"entry": {"trace": {"errorsClassified": [{
                "errorMessage": "original dispatch failure",
            }]}}},
        }
        runner.harness.return_value = foundation
        with self.assertRaisesRegex(JourneyError, "original provider failure"):
            send_stop(runner, "agent", {})
        self.assertEqual(runner.station_readback["sendStopFailure"], {
            "runtime": snapshot, "foundation": foundation, "turn": replay,
        })
        runner.harness.assert_called_once_with("getFoundationTurnEvidence", {
            "conversationId": "original-topic", "turnId": "original-turn",
        })
        self.assertEqual(runner.station_readback["sendStopProviderRequests"], requests)
        self.assertIsNone(runner.minimum_provider_fixture.server.response_gate)

    def test_diagnostic_failure_preserves_the_original_error_and_releases_hold(self) -> None:
        runner = mock.MagicMock()
        runner.runtime_manifest = {"runId": "diagnostic-failure"}
        runner.station_readback = {}
        runner.select_agent_chat.side_effect = JourneyError("original provider failure")
        runner.runtime_snapshot.side_effect = RuntimeError("readback unavailable")
        runner.minimum_provider_fixture.snapshot.side_effect = RuntimeError("request log unavailable")
        with self.assertRaisesRegex(JourneyError, "original provider failure"):
            send_stop(runner, "agent", {})
        self.assertEqual(runner.station_readback["sendStopFailure"], {
            "diagnosticError": "readback unavailable",
        })
        self.assertEqual(
            runner.station_readback["sendStopProviderRequestsError"], "request log unavailable",
        )
        self.assertIsNone(runner.minimum_provider_fixture.server.response_gate)

    def test_follow_up_uses_the_product_suggestion_selector(self) -> None:
        source = SCENARIOS.read_text(encoding="utf-8")
        follow_up = source.split("def follow_up(", 1)[1].split(
            "\ndef send_stop(",
            1,
        )[0]

        self.assertIn("data-pt-agent-follow-up", follow_up)
        self.assertIn('data-pt-agent-follow-up-action="add"', follow_up)
        self.assertIn('data-pt-agent-follow-up-action="send"', follow_up)
        self.assertIn("runner.wait_visible_element(", follow_up)
        self.assertIn("runner.click_visible(suggestion_selector", follow_up)
        self.assertNotIn("click_text(", follow_up)
        self.assertNotIn(
            "querySelectorAll('button[aria-expanded]')",
            follow_up,
        )


class SendStopQueueHistoryTests(unittest.TestCase):
    def run_journey(self, *, queue_change=None, history_change=None, running_change=None):
        runner = mock.MagicMock()
        runner.runtime_manifest = {"runId": "queue-history"}
        runner.station_readback = {}
        runner.runtime_snapshot.return_value = {
            "currentSessionKey": "topic", "operation": {
                "conversationId": "topic", "turnId": "active",
            },
        }
        runner.active_snapshot.return_value = runner.runtime_snapshot.return_value
        runner.driver.execute_script.return_value = False
        composer = runner.driver.find_element.return_value
        value = ""

        def type_text(text):
            nonlocal value
            value += text

        def enter(key, **_):
            nonlocal value
            if key == NativeKey.ENTER:
                value = ""

        composer.send_keys.side_effect = type_text
        composer.get_attribute.side_effect = lambda _: value
        runner.press_native_key.side_effect = enter
        queue = {"entries": [{
            "admitted_turn_id": "queued", "user_input": "Draft during running turn",
        }]}
        if queue_change:
            queue_change(queue)
        runner.invoke_readback_command.return_value = queue
        original = {"role": "user", "turnId": "active", "content": "Wait for my cancellation."}
        running = {"messages": [copy.deepcopy(original)]}
        history = {"messages": [
            original,
            {"role": "assistant", "turnId": "active", "status": "cancelled"},
            {"role": "user", "turnId": "queued", "content": "Draft during running turn"},
            {"role": "assistant", "turnId": "queued", "status": "completed",
             "content": "Serial successor queue-history"},
        ]}
        if running_change:
            running_change(running)
        if history_change:
            history_change(history)
        runner.conversation_readback.side_effect = [running, history]

        def observe(probe, description, **_):
            result = probe()
            if not result:
                raise JourneyError(description)
            return result

        with mock.patch(
            "tooling.acceptance.gates.agent.chat_conversation_scenarios.select_model",
        ), mock.patch(
            "tooling.acceptance.gates.agent.chat_conversation_scenarios.wait_until",
            side_effect=observe,
        ):
            return send_stop(runner, "agent", {})

    def test_pending_input_is_durable_in_queue_then_in_promoted_history(self) -> None:
        result = self.run_journey()
        self.assertEqual(result["runningQueue"]["entries"][0]["admitted_turn_id"], "queued")
        self.assertEqual(len(result["stationReadback"]["messages"]), 4)

    def test_missing_or_reused_queued_turn_identity_fails(self) -> None:
        for identity in ("", "active"):
            with self.subTest(identity=identity), self.assertRaisesRegex(
                JourneyError, "own durable Turn identity",
            ):
                self.run_journey(queue_change=lambda data: data["entries"][0].update(
                    admitted_turn_id=identity,
                ))

    def test_wrong_successor_cannot_satisfy_the_terminal_marker(self) -> None:
        with self.assertRaisesRegex(JourneyError, "serial successor completion"):
            self.run_journey(history_change=lambda data: data["messages"][-1].update(
                turnId="foreign",
            ))

    def test_missing_changed_or_duplicate_promoted_input_fails(self) -> None:
        changes = (
            lambda data: data["messages"].pop(2),
            lambda data: data["messages"][2].update(content="changed input"),
            lambda data: data["messages"].append(copy.deepcopy(data["messages"][2])),
        )
        for change in changes:
            with self.subTest(change=change), self.assertRaisesRegex(
                JourneyError, "exact durable user message",
            ):
                self.run_journey(history_change=change)

    def test_pending_input_must_not_materialize_while_original_turn_is_held(self) -> None:
        with self.assertRaisesRegex(JourneyError, "original execution history"):
            self.run_journey(running_change=lambda data: data["messages"].append({
                "role": "user", "turnId": "queued", "content": "Draft during running turn",
            }))


class ClarificationNativeInputTests(unittest.TestCase):
    def runner(self, *, enabled: bool = True) -> mock.Mock:
        runner = mock.Mock()
        runner.runtime_binding.native_adapter.read_clipboard.return_value = b"previous clipboard"
        runner.driver.find_element.return_value.get_attribute.return_value = "Own destination"
        runner.driver.find_element.return_value.is_enabled.return_value = enabled
        return runner

    @staticmethod
    def observe(probe, description):
        result = probe()
        if result is None:
            raise JourneyError(description)
        return result

    def test_native_paste_enters_controlled_answer_before_restoring_clipboard(self) -> None:
        runner = self.runner()
        with mock.patch(
            "tooling.acceptance.gates.agent.chat_conversation_scenarios.wait_until",
            side_effect=self.observe,
        ):
            result = enter_clarification_answer(runner, "Own destination")

        self.assertEqual(result["value"], "Own destination")
        self.assertEqual(
            runner.press_native_key.call_args_list,
            [
                mock.call(
                    NativeKey.A, selector="[data-pt-agent-clarification-input]",
                    modifiers=(NativeModifier.PRIMARY,),
                ),
                mock.call(NativeKey.V, modifiers=(NativeModifier.PRIMARY,)),
            ],
        )
        self.assertEqual(
            runner.runtime_binding.native_adapter.write_clipboard.call_args_list,
            [mock.call(b"Own destination"), mock.call(b"previous clipboard")],
        )
        runner.set_input_value.assert_not_called()

    def test_dom_value_without_enabled_submit_is_not_an_admitted_answer(self) -> None:
        runner = self.runner(enabled=False)
        with mock.patch(
            "tooling.acceptance.gates.agent.chat_conversation_scenarios.wait_until",
            side_effect=self.observe,
        ), self.assertRaisesRegex(JourneyError, "controlled clarification answer"):
            enter_clarification_answer(runner, "Own destination")

        runner.runtime_binding.native_adapter.write_clipboard.assert_called_with(b"previous clipboard")

    def test_native_input_failure_restores_clipboard_without_synthetic_fallback(self) -> None:
        runner = self.runner()
        runner.press_native_key.side_effect = RuntimeError("native focus lost")
        with self.assertRaisesRegex(RuntimeError, "native focus lost"):
            enter_clarification_answer(runner, "Own destination")

        runner.runtime_binding.native_adapter.write_clipboard.assert_called_with(b"previous clipboard")
        runner.set_input_value.assert_not_called()


class ClarificationRestoreOracleTests(unittest.TestCase):
    def run_restore(
        self, *, changed_question=None, changed_decision=None,
        restored_topic="topic", forbid_redundant_navigation=False,
        boot_pending=False, restore_off_agent=False,
        restored_capture_budget=None,
        use_decision_observer=True, changed_result=None,
    ):
        runner = mock.Mock()
        runner.runtime_manifest = {"runId": "restore-oracle"}
        runner.journey_evidence = {}
        runner.dom_evidence = {}
        runner.screenshots = {}
        captures = {"restored": 0, "submitted": False}

        def screenshot():
            if boot["restarted"] and not captures["submitted"]:
                captures["restored"] += 1
                if (restored_capture_budget is not None
                        and captures["restored"] > restored_capture_budget):
                    raise JourneyError("duplicate restored capture consumed the pending question budget")
            return b"native-question-png"

        runner.driver.get_screenshot_as_png.side_effect = screenshot

        def click(selector, *args, **kwargs):
            if selector == "[data-pt-agent-clarification-submit]":
                captures["submitted"] = True

        runner.click_visible.side_effect = click
        runner.runtime_snapshot.return_value = {
            "currentSessionKey": "topic",
            "operation": {"turnId": "turn"},
        }
        boot = {"restarted": False, "ready": not boot_pending, "navigated": False}

        def restart():
            boot["restarted"] = True
            runner.runtime_snapshot.return_value = {
                "currentSessionKey": restored_topic,
                "operation": None if boot_pending else {"turnId": "turn"},
            }

        def harness(command, *args, **kwargs):
            if command == "getFoundationTurnEvidence" and boot["restarted"] and (
                not boot["ready"] or (restore_off_agent and not boot["navigated"])
            ):
                raise JourneyError("agent.acceptance.agentMissing")
            if command == "navigateToAgent" and forbid_redundant_navigation:
                raise JourneyError("redundant navigation expired the waiting question")
            if command == "navigateToAgent":
                boot["navigated"] = True
            if command == "getFoundationTurnEvidence":
                call = {
                    "toolCallId": "tool", "toolName": "ask_user",
                    "approvalId": "approval", "decisionRevision": 0,
                }
                if captures["submitted"]:
                    call.update(
                        status=7, decisionRevision=1, decisionId="decision",
                        resultId="result", result="Own destination",
                    )
                    if changed_result:
                        call.update(changed_result)
                return {"diagnostics": {"replay": {
                    "conversationId": "topic", "turnId": "turn", "toolCalls": [call],
                }}}

        runner.harness.side_effect = harness
        question = {
            "toolCallId": "tool",
            "prompt": "Choose the acceptance destination.",
            "choices": [
                {"value": "First choice", "label": "First choice"},
                {"value": "Second choice", "label": "Second choice"},
            ],
            "other": "Other",
        }
        question_reads = iter([question, changed_question or question])

        def execute_script(script, *args):
            if "sc-clarify__prompt" in script:
                return next(question_reads)
            return True

        runner.driver.execute_script.side_effect = execute_script
        runner.driver.find_element.return_value.get_attribute.return_value = (
            "Own unfinished destination"
        )
        runner.driver.find_element.return_value.is_enabled.return_value = True
        initial_text = "Choose the acceptance destination.First choiceSecond choiceOtherSubmit answer"

        def visible(selector, *args, **kwargs):
            if selector == '[data-pt-primary-nav="agent"] button' and boot["restarted"]:
                boot["ready"] = True
            if selector == "[data-pt-agent-composer-input]" and boot["restarted"]:
                if restore_off_agent and not boot["navigated"]:
                    raise JourneyError("timed out waiting for restored Agent chat ready")
                boot["ready"] = True
                runner.runtime_snapshot.return_value = {
                    "currentSessionKey": restored_topic,
                    "operation": {"turnId": "turn"},
                }
            if selector == "[data-pt-agent-clarification]":
                return {
                    "text": initial_text,
                    "attributes": {"data-pt-agent-clarification": "tool"},
                }
            if selector == '[data-pt-agent-clarification="tool"]':
                return {"text": initial_text + "Own unfinished destination"}
            if "clarification-answer" in selector:
                return {"text": "Own destination"}
            return {"text": "", "attributes": {"aria-expanded": "false"}}

        runner.wait_visible_element.side_effect = visible
        runner.visible_element_state.side_effect = lambda *_args, **_kwargs: (
            None if restore_off_agent and not boot["navigated"] else {"text": ""}
        )
        runner.invoke_readback_command.return_value = {
            "conversation": {"conversation_id": "topic"},
        }
        runner.conversation_readback.return_value = {
            "messages": [{
                "role": "assistant",
                "content": "Clarification accepted restore-oracle",
            }],
        }
        runner.minimum_provider_fixture.snapshot.return_value = [
            {"hasExpectedToolResult": True},
        ]
        before = {"approvalId": "approval", "decisionRevision": 0}
        observer = mock.Mock(side_effect=[
            before, changed_decision or before,
            {"resultId": "result", "result": "Own destination"},
        ])
        with mock.patch(
            "tooling.acceptance.gates.agent.chat_conversation_scenarios.enter_clarification_answer",
            return_value={"value": "Own unfinished destination", "submitEnabled": True},
        ), mock.patch(
            "tooling.acceptance.gates.agent.chat_conversation_scenarios.observe_clarification_drafts",
            return_value=[],
        ), mock.patch(
            "tooling.acceptance.gates.agent.chat_conversation_scenarios.wait_until",
            return_value=True,
        ), mock.patch(
            "tooling.acceptance.gates.agent.chat_topic_scenarios.select_topic",
        ):
            result = clarification(
                runner, "agent", {}, restart=restart,
                choose_model=mock.Mock(),
                decision_observer=observer if use_decision_observer else None,
                send_by_button=True,
            )
        if restored_topic != "topic":
            runner.harness.assert_any_call("navigateToAgent", timeout=120)
        return result

    def test_native_restart_reuses_the_already_restored_topic_before_expiry(self) -> None:
        result = self.run_restore(forbid_redundant_navigation=True)
        self.assertEqual(result["answer"], "Own destination")
        self.assertEqual(result["decisionBefore"], result["decisionRestored"])

    def test_same_restored_question_capture_does_not_repeat_before_submission(self) -> None:
        result = self.run_restore(restored_capture_budget=1)
        self.assertEqual(result["answer"], "Own destination")
        self.assertEqual(result["decisionBefore"], result["decisionRestored"])

    def test_conversation_reads_original_tool_result_outside_display_history(self) -> None:
        result = self.run_restore(use_decision_observer=False)
        self.assertEqual(result["decisionAfter"]["result"], "Own destination")
        self.assertNotIn("Own destination", json.dumps(result["stationReadback"]))

    def test_conversation_rejects_missing_foreign_or_changed_tool_result(self) -> None:
        for change in (
            {"toolCallId": "foreign-tool"}, {"approvalId": "foreign-approval"},
            {"resultId": ""}, {"result": "another answer"}, {"status": 2},
            {"decisionId": ""}, {"decisionRevision": 2},
        ):
            with self.subTest(change=change), self.assertRaises(JourneyError):
                self.run_restore(use_decision_observer=False, changed_result=change)

    def test_native_restart_waits_for_chat_before_agent_bound_readback(self) -> None:
        result = self.run_restore(boot_pending=True, forbid_redundant_navigation=True)
        self.assertEqual(result["answer"], "Own destination")
        self.assertEqual(result["decisionBefore"], result["decisionRestored"])

    def test_native_restart_reopens_agent_from_the_ready_chat_page_before_readback(self) -> None:
        result = self.run_restore(
            restored_topic=None, boot_pending=True, restore_off_agent=True,
        )
        self.assertEqual(result["answer"], "Own destination")
        self.assertEqual(result["decisionBefore"], result["decisionRestored"])

    def test_off_page_retained_topic_state_still_requires_agent_navigation(self) -> None:
        result = self.run_restore(boot_pending=True, restore_off_agent=True)
        self.assertEqual(result["answer"], "Own destination")

    def test_native_restart_reopens_the_original_topic_when_another_is_selected(self) -> None:
        result = self.run_restore(restored_topic="another-topic")
        self.assertEqual(result["answer"], "Own destination")

    def test_restored_textarea_content_does_not_change_the_question(self) -> None:
        result = self.run_restore()
        self.assertEqual(result["answer"], "Own destination")
        self.assertEqual(result["decisionBefore"], result["decisionRestored"])

    def test_changed_prompt_choices_or_tool_identity_still_fail(self) -> None:
        for field, value in (
            ("prompt", "A different question"),
            ("choices", [{"value": "Other choice", "label": "Other choice"}]),
            ("toolCallId", "foreign-tool"),
        ):
            with self.subTest(field=field), self.assertRaisesRegex(
                JourneyError, "Reload changed the pending question",
            ):
                self.run_restore(changed_question={
                    "toolCallId": "tool",
                    "prompt": "Choose the acceptance destination.",
                    "choices": [
                        {"value": "First choice", "label": "First choice"},
                        {"value": "Second choice", "label": "Second choice"},
                    ],
                    "other": "Other",
                    field: value,
                })

    def test_same_ui_cannot_hide_a_changed_station_decision(self) -> None:
        with self.assertRaisesRegex(JourneyError, "Reload changed the pending question"):
            self.run_restore(changed_decision={
                "approvalId": "approval", "decisionRevision": 1,
            })


class RetainedClarificationCleanupTests(unittest.TestCase):
    def test_owned_retained_turn_is_cancelled_before_scoped_deletion(self) -> None:
        runner = mock.Mock()
        runner.station_readback = {}
        agent_id = "agent_" + "a" * 24
        turn_id = "turn_" + "b" * 24
        conversation_id = "d415aa75-9638-49f3-997b-ddce88d86bcd"
        cancelled = False
        deleted = False
        runner.station_agent_absent.side_effect = lambda _: deleted
        runner.station_agent.return_value = {"title": "Profile " + "c" * 16}
        runner.harness.return_value = {"diagnostics": {"replay": {
            "agentId": agent_id, "turnId": turn_id, "conversationId": conversation_id,
        }}}

        def command(name, arguments):
            nonlocal cancelled, deleted
            if name == "agent_cancel_turn":
                self.assertEqual(arguments, {"turn_id": turn_id})
                cancelled = True
            if name == "agents_delete_preview":
                return {"scopeHash": "retained-scope"}
            if name == "agents_delete":
                if not cancelled:
                    raise RuntimeError("[ACTIVE_DEPENDENCY] retained turn is active")
                self.assertEqual(arguments["expected_scope_hash"], "retained-scope")
                deleted = True
            return {}

        runner.invoke_readback_command.side_effect = command
        with mock.patch.dict("os.environ", {
            "PT_U10_RETAINED_AGENT": agent_id,
            "PT_U10_RETAINED_RUN": "c" * 16,
            "PT_U10_RETAINED_TURN": turn_id,
            "PT_U10_RETAINED_CONVERSATION": conversation_id,
        }):
            remove_owned_failed_fixture(runner)
        self.assertTrue(cancelled and deleted)

    def test_foreign_retained_turn_is_not_cancelled_or_deleted(self) -> None:
        runner = mock.Mock()
        runner.station_agent_absent.return_value = False
        runner.station_agent.return_value = {"title": "Profile " + "c" * 16}
        runner.harness.return_value = {"diagnostics": {"replay": {
            "agentId": "foreign-agent", "turnId": "turn_" + "b" * 24,
            "conversationId": "d415aa75-9638-49f3-997b-ddce88d86bcd",
        }}}
        with mock.patch.dict("os.environ", {
            "PT_U10_RETAINED_AGENT": "agent_" + "a" * 24,
            "PT_U10_RETAINED_RUN": "c" * 16,
            "PT_U10_RETAINED_TURN": "turn_" + "b" * 24,
            "PT_U10_RETAINED_CONVERSATION": "d415aa75-9638-49f3-997b-ddce88d86bcd",
        }), self.assertRaisesRegex(JourneyError, "retained turn"):
            remove_owned_failed_fixture(runner)
        runner.invoke_readback_command.assert_not_called()


if __name__ == "__main__":
    unittest.main()
