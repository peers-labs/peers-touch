from __future__ import annotations

import copy
import base64
import hashlib
import json
import subprocess
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import Mock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from tooling.acceptance.gates.agent.governed_tool_development import (
    FIXTURE_CLIPBOARD_TEXT,
    FIXTURE_LOOP_MARKER,
    FIXTURE_TOOL_NAME,
    GovernedToolDevelopmentError,
    OpenAIProviderFixture,
    RemoteProviderBridge,
    ROOT,
    evaluate_governed_tool,
)
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, JourneyError, wait_until


def valid_journey() -> dict[str, object]:
    return {
        "assertions": {
            "nativeApprovalSubmittedOnce": True,
            "oneExecutionAndSideEffect": True,
            "durableLineageComplete": True,
            "stationReplayEqual": True,
            "nativeReceiverAuthoritative": True,
            "cleanupComplete": True,
        },
        "receiver-dom": {
            "visible": True,
            "status": "success",
            "governanceVisible": True,
        },
        "station-readback": {
            "entityKind": "agent-tool-call-lineage",
            "sourceHash": "a" * 64,
            "replayHash": "a" * 64,
        },
        "cleanup": {"status": "clean"},
    }


def valid_provider_requests() -> list[dict[str, object]]:
    return [
        {
            "path": "/v1/chat/completions",
            "stream": True,
            "authorizationPresent": True,
            "hasToolResult": False,
            "hasExpectedToolResult": False,
            "toolNames": [FIXTURE_TOOL_NAME],
        },
        {
            "path": "/v1/chat/completions",
            "stream": True,
            "authorizationPresent": True,
            "hasToolResult": True,
            "hasExpectedToolResult": True,
            "toolNames": [FIXTURE_TOOL_NAME],
        },
    ]


class ForeignSkillReadDenialTest(unittest.TestCase):
    def runner(self, envelope):
        runner = Mock()
        runner.driver.execute_async_script.return_value = envelope
        runner.invoke_readback_command = lambda *args, **kwargs: (
            AgentNativeJourney.invoke_readback_command(runner, *args, **kwargs)
        )
        return runner

    def denied_envelope(self):
        return {"transportOk": True, "value": {"ok": False, "error": {
            "code": "NOT_FOUND", "message": "skills_get failed",
            "details": {"status": 404, "error_code": "AGENT_4004"},
        }}}

    def test_all_three_reads_require_original_skill_owner_rejections(self):
        from tooling.acceptance.gates.agent.skill_zip_scope_journey import foreign_skill_read_denials

        envelope = self.denied_envelope()
        runner = self.runner(envelope)
        denied = foreign_skill_read_denials(runner, "original-skill", "owner-agent")
        self.assertEqual(set(denied), {"skills_get:2", "skills_versions:2", "skills_get:1"})
        self.assertTrue(all(value == {"rejected": True, "error": envelope["value"]["error"]}
                            for value in denied.values()))
        self.assertEqual(
            [(call.args[1], call.args[2]) for call in runner.driver.execute_async_script.call_args_list],
            [
                ("skills_get", {"library_scope": 2, "id": "original-skill"}),
                ("skills_versions", {"library_scope": 2, "id": "original-skill"}),
                ("skills_get", {"agent_id": "owner-agent", "library_scope": 1, "id": "original-skill"}),
            ],
        )

    def test_transport_timeout_and_unavailable_invoke_cannot_prove_denial(self):
        from tooling.acceptance.gates.agent.skill_zip_scope_journey import foreign_skill_read_denials

        runner = self.runner(None)
        runner.driver.execute_async_script.side_effect = TimeoutError("no authorization response")
        with self.assertRaises(TimeoutError):
            foreign_skill_read_denials(runner, "original-skill", "owner-agent")
        for error in ("Tauri invoke unavailable", "lost transport", "NOT_FOUND AGENT_4004"):
            with self.subTest(error=error), self.assertRaises(JourneyError):
                foreign_skill_read_denials(
                    self.runner({"transportOk": False, "error": error}), "original-skill", "owner-agent",
                )

    def test_unrelated_missing_route_auth_and_internal_errors_cannot_prove_denial(self):
        from tooling.acceptance.gates.agent.skill_zip_scope_journey import foreign_skill_read_denials

        for error in (
            None, "AGENT_4004", {"code": "NOT_FOUND", "message": "no route"},
            {"code": "UNAUTHORIZED", "details": {"status": 401, "error_code": "AGENT_4004"}},
            {"code": "NOT_FOUND", "details": {"status": 404, "error_code": "unknown_route"}},
            {"code": "INTERNAL_ERROR", "details": {"status": 500, "error_code": "AGENT_5000"}},
        ):
            with self.subTest(error=error), self.assertRaises(JourneyError):
                foreign_skill_read_denials(self.runner({
                    "transportOk": True, "value": {"ok": False, "error": error},
                }), "original-skill", "owner-agent")
        with self.assertRaises(JourneyError):
            foreign_skill_read_denials(self.runner({
                "transportOk": True, "value": {"ok": True, "data": {"status": "{}"}},
            }), "original-skill", "owner-agent")


class GovernedToolDevelopmentTest(unittest.TestCase):
    def test_live_forwarding_keeps_original_wire_and_omits_private_bytes_from_evidence(self) -> None:
        observed = []
        reply = b'data: {"choices":[{"delta":{"content":"actual upstream response"}}]}\n\ndata: [DONE]\n\n'

        class Upstream(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                observed.append({
                    "path": self.path,
                    "authorization": self.headers.get("Authorization"),
                    "body": self.rfile.read(int(self.headers["Content-Length"])),
                })
                self.send_response(200)
                self.send_header("Content-Length", str(len(reply)))
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                self.wfile.write(reply)

            def log_message(self, *_args: object) -> None:
                pass

        upstream = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        worker = threading.Thread(target=upstream.serve_forever, daemon=True)
        worker.start()
        fixture = OpenAIProviderFixture(terminal_content="script must never run")
        fixture.server.live_upstream_url = f"http://127.0.0.1:{upstream.server_port}/vendor"
        fixture.server.response_gate = threading.Event()
        fixture.start()
        png = b"private test PNG bytes"
        image = base64.b64encode(png).decode()
        wav = b"private test WAV bytes"
        audio = base64.b64encode(wav).decode()
        payload = {
            "model": "actual-vendor-model", "stream": True,
            "messages": [
                {"role": "tool", "tool_call_id": "original-shot", "content": "screenshot applied"},
                {"role": "user", "content": [{"type": "image_url", "image_url": {
                    "url": "data:image/png;base64," + image,
                }}, {"type": "input_audio", "input_audio": {
                    "data": audio, "format": "wav",
                }}]},
            ],
        }
        encoded = json.dumps(payload, separators=(", ", ": ")).encode()
        result = {}

        def send_request() -> None:
            try:
                request = urllib.request.Request(
                    f"http://127.0.0.1:{fixture.port}/v1/chat/completions", data=encoded,
                    headers={"Authorization": "Bearer upstream-private-key", "Content-Type": "application/json"},
                )
                with urllib.request.urlopen(request, timeout=5) as response:
                    result["reply"] = response.read()
            except Exception as error:
                result["error"] = error

        sender = threading.Thread(target=send_request, daemon=True)
        try:
            sender.start()
            wait_until(lambda: fixture.snapshot(), "original request recorded before forwarding", timeout=2)
            self.assertEqual(observed, [])
            fixture.server.response_gate.set()
            sender.join(timeout=5)
            self.assertFalse(sender.is_alive())
            self.assertEqual(result, {"reply": reply})
            self.assertEqual(observed, [{
                "path": "/vendor/chat/completions",
                "authorization": "Bearer upstream-private-key", "body": encoded,
            }])
            evidence, = fixture.snapshot()
            self.assertEqual(evidence["requestBodySha256"], hashlib.sha256(encoded).hexdigest())
            self.assertEqual(evidence["imageInputs"][0]["sha256"], hashlib.sha256(png).hexdigest())
            self.assertEqual(evidence["imageInputs"][0]["precedingToolCallIds"], ["original-shot"])
            self.assertEqual(evidence["audioInputs"], [{
                "messageIndex": 1, "role": "user", "byteSize": len(wav),
                "sha256": hashlib.sha256(wav).hexdigest(),
                "precedingToolCallIds": ["original-shot"],
            }])
            self.assertTrue(evidence["liveUpstream"])
            self.assertEqual(evidence["upstreamStatus"], 200)
            self.assertNotIn(image, json.dumps(evidence))
            self.assertNotIn(audio, json.dumps(evidence))
            self.assertNotIn("upstream-private-key", json.dumps(evidence))
            self.assertNotIn("script must never run", json.dumps(evidence))
        finally:
            fixture.server.response_gate.set()
            sender.join(timeout=5)
            fixture.stop()
            upstream.shutdown()
            upstream.server_close()
            worker.join(timeout=5)
            self.assertFalse(worker.is_alive())

    def test_live_request_barrier_timeout_does_not_forward_or_generate_a_reply(self) -> None:
        fixture = OpenAIProviderFixture(terminal_content="script must never run")
        fixture.server.live_upstream_url = "http://127.0.0.1:1/vendor"
        fixture.server.response_gate = threading.Event()
        fixture.server.response_gate_timeout_seconds = 0.05
        fixture.start()
        try:
            request = urllib.request.Request(
                f"http://127.0.0.1:{fixture.port}/v1/chat/completions",
                data=json.dumps({"model": "live", "stream": True, "messages": []}).encode(),
                headers={"Authorization": "Bearer upstream-private-key", "Content-Type": "application/json"},
            )
            with self.assertRaises(urllib.error.HTTPError) as raised:
                urllib.request.urlopen(request, timeout=2)
            self.assertEqual(raised.exception.code, 504)
            evidence, = fixture.snapshot()
            self.assertNotIn("upstreamStatus", evidence)
            self.assertFalse(fixture.server.response_gate.is_set())
            self.assertNotIn("script must never run", json.dumps(evidence))
        finally:
            fixture.stop()

    def test_skill_reply_uses_actual_versioned_tool_result(self) -> None:
        from tooling.acceptance.gates.agent.skill_zip_scope_journey import skill_reply

        fixture = OpenAIProviderFixture()
        fixture.server.terminal_content = skill_reply
        fixture.start()
        try:
            for version in (1, 2):
                label = f"PRICE-AB12-V{version}"
                messages = [
                    {"role": "user", "content": "Invent PRICE-FFFF-V2."},
                    {"role": "tool", "tool_call_id": f"actual-{version}",
                     "content": f"**Version**: {version}\nDisplay {label}."},
                ]
                response = self._request(fixture.port, fixture.api_key, messages)
                self.assertIn(label, response)
                self.assertNotIn("PRICE-FFFF", response)
                self.assertEqual(fixture.snapshot()[-1]["inputMessages"], messages)
            with self.assertRaises(ValueError):
                skill_reply({"messages": [{"role": "user", "content": "**Version**: 1 PRICE-AB12-V1"}]})
            with self.assertRaises(urllib.error.HTTPError) as failure:
                self._request(fixture.port, fixture.api_key, [
                    {"role": "tool", "tool_call_id": "wrong-pin",
                     "content": "**Version**: 1\nPRICE-AB12-V2"},
                ])
            self.assertEqual(failure.exception.code, 422)
        finally:
            fixture.stop()

    def test_independent_queue_input_does_not_repeat_a_historical_tool(self) -> None:
        from tooling.acceptance.gates.agent.receipt_recovery_journey import _direction_arguments

        fixture = OpenAIProviderFixture(expected_tool_result="original-receipt")
        fixture.server.repeat_tool_once_after_result = True
        fixture.server.continuation_tool_arguments = _direction_arguments
        queued = "Retain this independent queued input."
        fixture.server.terminal_user_prompts = {queued}
        fixture.start()
        try:
            response = self._request(fixture.port, fixture.api_key, [
                {"role": "user", "content": "original task"},
                {"role": "tool", "tool_call_id": "original-A", "content": "original-receipt"},
                {"role": "user", "content": queued},
            ])
            self.assertNotIn("tool_calls", response)
            self.assertIn(fixture.server.terminal_content, response)
            recorded = wait_until(
                lambda: (row if "responseToolName" in (row := fixture.snapshot()[-1]) else None),
                "provider records the completed response", timeout=5,
            )
            self.assertEqual(recorded["responseToolName"], "")
        finally:
            fixture.stop()

    def test_continuation_file_arguments_require_the_actual_received_direction(self) -> None:
        from tooling.acceptance.gates.agent.receipt_recovery_journey import _direction_arguments

        fixture = OpenAIProviderFixture(expected_tool_result="original-receipt")
        fixture.server.repeat_tool_once_after_result = True
        fixture.server.continuation_tool_arguments = _direction_arguments
        messages = [
            {"role": "user", "content": "original task"},
            {"role": "tool", "tool_call_id": "original-A", "content": "original-receipt"},
        ]
        direction = {"path": "revised.md", "content": "new rule from the received user message"}
        fixture.start()
        try:
            with self.assertRaises(urllib.error.HTTPError) as failure:
                self._request(fixture.port, fixture.api_key, messages)
            self.assertEqual(failure.exception.code, 422)
            received = messages + [{"role": "user", "content": json.dumps(direction)}]
            reply = self._request(fixture.port, fixture.api_key, received)
            chunks = [json.loads(line.removeprefix("data: ")) for line in reply.splitlines()
                      if line.startswith("data: ") and line != "data: [DONE]"]
            arguments = chunks[0]["choices"][0]["delta"]["tool_calls"][0]["function"]["arguments"]
            self.assertEqual(json.loads(arguments), direction)
            self.assertEqual(fixture.snapshot()[-1]["inputMessages"], received)
        finally:
            fixture.stop()

    def test_terminal_fixture_checks_documents_only_in_system_instructions(self) -> None:
        fixture = OpenAIProviderFixture(
            terminal_only=True,
            expected_system_documents={"soulMd": "SOUL marker", "agentsMd": "AGENTS marker"},
            terminal_content="documents received",
        )
        fixture.start()
        try:
            response = self._request(fixture.port, fixture.api_key, [
                {"role": "system", "content": "SOUL marker"},
                {"role": "user", "content": "AGENTS marker"},
            ])
            self.assertIn("documents received", response)
            self.assertNotIn("tool_calls", response)
            self.assertEqual(fixture.snapshot()[0]["systemDocuments"], {
                "soulMd": True, "agentsMd": False,
            })
            self.assertNotIn("SOUL marker", json.dumps(fixture.snapshot()))
        finally:
            fixture.stop()

    def test_accepts_complete_native_journey(self) -> None:
        assertions = evaluate_governed_tool(
            valid_journey(),
            valid_provider_requests(),
        )

        self.assertTrue(all(assertions.values()))

    def test_rejects_missing_provider_continuation(self) -> None:
        with self.assertRaisesRegex(
            GovernedToolDevelopmentError,
            "deterministicProviderSequence",
        ):
            evaluate_governed_tool(
                valid_journey(),
                valid_provider_requests()[:1],
            )

    def test_rejects_unproven_native_receiver(self) -> None:
        journey = copy.deepcopy(valid_journey())
        journey["receiver-dom"]["status"] = "unknown_side_effect"

        with self.assertRaisesRegex(
            GovernedToolDevelopmentError,
            "nativeReceiverObserved",
        ):
            evaluate_governed_tool(journey, valid_provider_requests())

    def test_rejects_ambient_clipboard_result(self) -> None:
        requests = valid_provider_requests()
        requests[1]["hasExpectedToolResult"] = False

        with self.assertRaisesRegex(
            GovernedToolDevelopmentError,
            "deterministicProviderSequence",
        ):
            evaluate_governed_tool(valid_journey(), requests)

    def test_fixture_emits_one_tool_call_then_terminal_continuation(self) -> None:
        fixture = OpenAIProviderFixture()
        fixture.start()
        try:
            initial = self._request(
                fixture.port,
                fixture.api_key,
                [{"role": "user", "content": "run the governed tool"}],
            )
            continuation = self._request(
                fixture.port,
                fixture.api_key,
                [
                    {"role": "user", "content": "run the governed tool"},
                    {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [{
                            "id": "provider-call-1",
                            "type": "function",
                            "function": {
                                "name": FIXTURE_TOOL_NAME,
                                "arguments": "{}",
                            },
                        }],
                    },
                    {
                        "role": "tool",
                        "tool_call_id": "provider-call-1",
                        "content": (
                            '{"output":{"text":"'
                            f'{FIXTURE_CLIPBOARD_TEXT}'
                            '"}}'
                        ),
                    },
                ],
            )
        finally:
            fixture.stop()

        self.assertIn('"finish_reason":"tool_calls"', initial)
        self.assertIn(f'"name":"{FIXTURE_TOOL_NAME}"', initial)
        self.assertIn("Governed tool execution completed.", continuation)
        self.assertIn('"finish_reason":"stop"', continuation)
        requests = fixture.snapshot()
        self.assertEqual(len(requests), 2)
        self.assertFalse(requests[0]["hasToolResult"])
        self.assertTrue(requests[1]["hasToolResult"])
        self.assertTrue(requests[1]["hasExpectedToolResult"])

    def test_fixture_rejects_a_different_run_credential(self) -> None:
        fixture = OpenAIProviderFixture()
        fixture.start()
        try:
            with self.assertRaises(urllib.error.HTTPError) as raised:
                self._request(
                    fixture.port,
                    f"{fixture.api_key}-wrong",
                    [{"role": "user", "content": "run the governed tool"}],
                )
        finally:
            fixture.stop()

        self.assertEqual(raised.exception.code, 422)
        self.assertFalse(fixture.snapshot()[0]["authorizationPresent"])

    def test_fixture_repeats_tool_call_for_explicit_loop_budget_prompt(
        self,
    ) -> None:
        fixture = OpenAIProviderFixture()
        fixture.start()
        try:
            continuation = self._request(
                fixture.port,
                fixture.api_key,
                [
                    {
                        "role": "user",
                        "content": f"[{FIXTURE_LOOP_MARKER}] repeat",
                    },
                    {
                        "role": "tool",
                        "tool_call_id": "provider-call-1",
                        "content": (
                            '{"output":{"text":"'
                            f'{FIXTURE_CLIPBOARD_TEXT}'
                            '"}}'
                        ),
                    },
                ],
            )
        finally:
            fixture.stop()

        self.assertIn('"finish_reason":"tool_calls"', continuation)
        self.assertIn(f'"name":"{FIXTURE_TOOL_NAME}"', continuation)
        self.assertNotIn("Governed tool execution completed.", continuation)
        self.assertTrue(fixture.snapshot()[0]["repeatUntilStopped"])

    def test_fixture_cleanup_is_safe_before_start(self) -> None:
        fixture = OpenAIProviderFixture()

        fixture.stop()

        self.assertFalse(fixture.started)

    def test_remote_bridge_resolves_station_container_gateway(self) -> None:
        bridge = object.__new__(RemoteProviderBridge)
        bridge.compose_project = "pt-station-two"
        bridge.compose_service = "station"
        bridge.transport = Mock()
        bridge.transport.run_argv.side_effect = [
            subprocess.CompletedProcess(
                args=["docker", "ps"],
                returncode=0,
                stdout="container-id\n",
                stderr="",
            ),
            subprocess.CompletedProcess(
                args=["docker", "inspect"],
                returncode=0,
                stdout="172.21.0.1\n",
                stderr="",
            ),
        ]

        gateway = bridge._resolve_station_gateway()

        self.assertEqual(gateway, "172.21.0.1")
        self.assertEqual(
            bridge.transport.run_argv.call_args_list[0].args[0],
            (
                "docker",
                "ps",
                "-q",
                "--filter",
                "label=com.docker.compose.project=pt-station-two",
                "--filter",
                "label=com.docker.compose.service=station",
            ),
        )

    def test_remote_bridge_parses_compose_project_name(self) -> None:
        self.assertEqual(
            RemoteProviderBridge._compose_project_name(
                "docker compose -p pt-station-two up -d station"
            ),
            "pt-station-two",
        )
        self.assertEqual(
            RemoteProviderBridge._compose_project_name(
                "docker compose --project-name=pt-station-two up"
            ),
            "pt-station-two",
        )

    def test_runner_uses_profile_two_reverse_tunnel_and_dedicated_harness(
        self,
    ) -> None:
        source = (
            ROOT
            / "tooling/acceptance/gates/agent/"
            "governed_tool_development.py"
        ).read_text(encoding="utf-8")

        self.assertIn("resolve_machine_profile()", source)
        self.assertIn("AGENT_V2_GOVERNED_TOOL_GATE", source)
        self.assertIn("start_reverse_forward(", source)
        self.assertIn('"runGovernedToolDevelopment"', source)
        self.assertIn("seed_native_actor_identity(", source)
        self.assertIn("persist_native_actor_identity(", source)
        self.assertIn("OPERATION_SCENARIO_ACTOR_ACCOUNT", source)
        self.assertIn("OPERATION_SCENARIO_IDENTITY_FIXTURE", source)
        self.assertIn('"providerApiKey": provider_fixture.api_key', source)
        self.assertIn("create_native_desktop_adapter()", source)
        self.assertIn("native_adapter.write_clipboard(original_clipboard)", source)
        self.assertNotIn("agent_v2_gate.py", source)
        self.assertNotIn("J02_ACTOR_ACCOUNT", source)
        self.assertNotIn("J02_IDENTITY_FIXTURE", source)
        self.assertNotIn("reset_fixture", source)
        enrollment = source.find("confirm_native_actor_identity_enrollment(")
        persistence = source.find(
            "persist_native_actor_identity(",
            enrollment,
        )
        journey = source.find('"runGovernedToolDevelopment"', persistence)
        self.assertGreaterEqual(enrollment, 0)
        self.assertGreater(persistence, enrollment)
        self.assertGreater(journey, persistence)
        harness_source = (
            ROOT / "apps/desktop/src/acceptance/agent/harness.ts"
        ).read_text(encoding="utf-8")
        self.assertIn("api_key: apiKey", harness_source)
        self.assertRegex(
            harness_source,
            r"if \(candidateMode && cell === 'AS-05A'\) \{\s+"
            r"const aggregate = await runFoundationF04Scenario",
        )
        self.assertIn(
            "function foundationLoopBudgetReached(",
            harness_source,
        )
        self.assertIn(
            "agent.acceptance.foundationToolLoopUnexpectedTerminal:",
            harness_source,
        )
        self.assertIn(
            "foundationLoopBudgetReached,\n"
            "      'Foundation ToolCall loop budget'",
            harness_source,
        )
        self.assertRegex(
            harness_source,
            r"approvalBranchesComplete:\s+!candidateMode\s+"
            r"\|\| cell !== 'AS-05A'",
        )
        refresh_start = harness_source.index(
            "async function refreshGovernedToolCapabilitySession",
        )
        refresh_end = harness_source.index(
            "async function refreshConnectorCapabilitySession", refresh_start,
        )
        refresh = harness_source[refresh_start:refresh_end]
        self.assertRegex(
            refresh,
            r"await api\.stopAgentClientExecutorSupervisor\(\);\s+"
            r"await api\.startAgentClientExecutorSupervisor\(\);\s+"
            r"await waitForCapabilitySessionEvidence\(\);",
        )
        self.assertRegex(
            harness_source,
            r"if \(executionAttemptCount === 0\) return 0;",
        )
        self.assertRegex(
            harness_source,
            r"executionAttemptCount:\s+\(\s+"
            r"\['CR-04I', 'REPLAY-O07I'\]\.includes\(cell\)\s+"
            r"&& platform === 'desktop_app'\s+"
            r"\) \? 2 : 1",
        )
        self.assertRegex(
            harness_source,
            r"stationFact\.executionAttemptCount\s+"
            r"=== expectedOutcome\.executionAttemptCount",
        )
        self.assertIn(
            "primary=${primaryMessage}; cleanup=${cleanupMessage}",
            harness_source,
        )
        journey_start = harness_source.find(
            "async function runGovernedToolDevelopmentJourney",
        )
        journey_end = harness_source.find(
            "interface CapabilityBindingCandidateFixture",
            journey_start,
        )
        self.assertGreaterEqual(journey_start, 0)
        self.assertGreater(journey_end, journey_start)
        governed_journey = harness_source[journey_start:journey_end]
        self.assertRegex(
            governed_journey,
            r"await useAgentStore\.getState\(\)\.loadAgents\(\);\s+"
            r"const agentStore = useAgentStore\.getState\(\);\s+"
            r"const priorSelection = agentStore\.selectedAgent;",
        )
        self.assertRegex(
            governed_journey,
            r"if \(priorSelection\) \{\s+"
            r"await api\.setSelectedAgent\(priorSelection\);\s+"
            r"useAgentStore\.getState\(\)\.setSelectedAgent\(priorSelection\);\s+"
            r"useAgentStore\.getState\(\)\.setAgentSurface\(\s+"
            r"priorSelection,\s+priorSurface,\s+\);\s+\}\s+"
            r"await navigateToAgentSessionSurface\(",
        )
        self.assertIn(
            "await refreshGovernedToolCapabilitySession(platform)",
            governed_journey,
        )
        self.assertIn(
            "deleteFoundationDisposableRuntimeFixture(runtimeFixture)",
            governed_journey,
        )
        self.assertIn(
            "fixture.providerId.startsWith(fixture.providerPrefix)",
            harness_source,
        )
        self.assertIn(
            "Number(replay.status) === AgentTurnStatus.COMPLETED",
            governed_journey,
        )
        self.assertIn(
            "isAgentLifecycleTerminalMutationError(typedError)",
            governed_journey,
        )
        self.assertIn(
            "cancellationStatus = typedError.details.terminal_status",
            governed_journey,
        )
        self.assertIn(
            "[AgentTurnStatus.COMPLETED]: 'completed'",
            harness_source,
        )
        self.assertIn(
            "const canonicalName = String(value ?? '').trim().toLowerCase();",
            harness_source,
        )
        self.assertRegex(
            harness_source,
            r"\]\.includes\(canonicalName\)\s+\? canonicalName\s+: 'unknown'",
        )
        self.assertNotIn("await api.deleteModel(", governed_journey)
        self.assertNotIn(
            "foundationApprovalExpiryCleanupDebugScope",
            harness_source,
        )
        self.assertNotIn(
            "reportFoundationApprovalExpiryCleanupDebug",
            harness_source,
        )
        self.assertIn(
            "if (!isFoundationResourceNotFound(error)) throw error;",
            harness_source,
        )
        self.assertIn(
            "if (isFoundationResourceNotFound(error)) return null;",
            harness_source,
        )
        self.assertIn(
            "modelDeleted: restoredProvider === null",
            harness_source,
        )
        self.assertIn("providerApiKey: string", harness_source)
        self.assertNotIn(
            "api_key: crypto.randomUUID()",
            harness_source,
        )

    def test_desktop_tool_decision_uses_turn_execution_off_main_thread(
        self,
    ) -> None:
        application_source = (
            ROOT
            / "apps/desktop/src-tauri/src/application/agent_turn/mod.rs"
        ).read_text(encoding="utf-8")
        command_source = (
            ROOT
            / "apps/desktop/src-tauri/src/interface/tauri_commands/agent_turn.rs"
        ).read_text(encoding="utf-8")

        self.assertIn(
            ".request_proto_with_policy::<_, agent::SubmitToolApprovalDecisionResponse>",
            application_source,
        )
        self.assertRegex(
            application_source,
            r"fn tool_decision_transport_policy\(\)"
            r" -> station_client::StationTransportPolicy \{\s+"
            r"station_client::StationTransportPolicy::TurnExecution",
        )
        command_start = command_source.index(
            "pub async fn agent_submit_tool_decision",
        )
        command_end = command_source.index(
            "#[tauri::command]",
            command_start,
        )
        decision_command = command_source[command_start:command_end]
        self.assertIn("run_blocking_agent_command(", decision_command)
        self.assertIn(
            '"agent.toolDecisionTaskFailed"',
            decision_command,
        )

    @staticmethod
    def _request(
        port: int,
        api_key: str,
        messages: list[dict[str, object]],
    ) -> str:
        payload = {
            "model": "mca-j03-model",
            "messages": messages,
            "stream": True,
            "tools": [{
                "type": "function",
                "function": {
                    "name": FIXTURE_TOOL_NAME,
                    "description": "Read the clipboard",
                    "parameters": {
                        "type": "object",
                        "properties": {},
                    },
                },
            }],
        }
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}/v1/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.read().decode("utf-8")


if __name__ == "__main__":
    unittest.main(verbosity=2)
