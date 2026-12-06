from __future__ import annotations

import ast
import hashlib
import json
import subprocess
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest import mock


ROOT = Path(__file__).resolve().parents[4]
RUNNER = ROOT / "tooling/acceptance/gates/agent/native_agent_runner.py"
CHAT_SUITE = ROOT / "tooling/acceptance/gates/agent/chat_native_suite.py"
HARNESS = ROOT / "apps/desktop/src/acceptance/agent/harness.ts"
GATES = ROOT / "tooling/acceptance/gates.yaml"
MATRIX = (
    ROOT
    / "tooling/acceptance/matrices/agent-core-lifecycle-native.yaml"
)
CLI_MATRIX = (
    ROOT
    / "tooling/acceptance/matrices/agent-cli-provider-primary-native.yaml"
)


class NativeAgentElementClickTests(unittest.TestCase):
    def runner(self, *, top=-80, visibility="visible", text="activity"):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        runner = owner.AgentNativeJourney.__new__(owner.AgentNativeJourney)
        element = mock.Mock()

        def execute(script, target, *arguments):
            self.assertIs(target, element)
            payload = {
                "script": script,
                "arguments": list(arguments),
                "top": top,
                "visibility": visibility,
                "text": text,
            }
            result = subprocess.run(
                ["node", "-e", """
                const fs = require('fs');
                const fixture = JSON.parse(fs.readFileSync(0, 'utf8'));
                global.window = { innerWidth: 800, innerHeight: 600 };
                global.getComputedStyle = () => ({
                  display: 'block', visibility: fixture.visibility, opacity: '1',
                });
                const element = {
                  textContent: fixture.text,
                  getClientRects: () => [{}],
                  getBoundingClientRect: () => ({
                    left: 100, right: 200, top: fixture.top,
                    bottom: fixture.top + 20, width: 100, height: 20,
                  }),
                };
                console.log(JSON.stringify(
                  new Function(fixture.script)(element, ...fixture.arguments),
                ));
                """],
                input=json.dumps(payload), text=True, capture_output=True, check=True,
            )
            return json.loads(result.stdout)

        runner.driver = mock.Mock()
        runner.driver.find_elements.return_value = [element]
        runner.driver.execute_script.side_effect = execute
        return runner, element

    def attempt(self, runner, **kwargs):
        with mock.patch(
            "tooling.acceptance.gates.agent.native_agent_runner.wait_until",
            side_effect=lambda predicate, _: predicate(),
        ):
            return runner.click_visible("button", "activity", **kwargs)

    def test_standard_click_admits_rendered_offscreen_element_for_driver_scroll(self):
        runner, element = self.runner()
        self.assertEqual(self.attempt(runner, text="activity"), {
            "selector": "button", "text": "activity",
        })
        element.click.assert_called_once_with()
        self.assertIsNone(runner._visible_web_element("button"))

    def test_hidden_or_wrong_text_element_never_reaches_click(self):
        for kwargs in ({"visibility": "hidden"}, {"text": "another activity"}):
            with self.subTest(kwargs=kwargs):
                runner, element = self.runner(top=100, **kwargs)
                self.assertIsNone(self.attempt(runner, text="activity"))
                element.click.assert_not_called()

    def test_pointer_sequence_keeps_viewport_admission_without_synthetic_scroll(self):
        runner, element = self.runner()
        self.assertIsNone(self.attempt(runner, pointer_sequence=True))
        element.click.assert_not_called()
        self.assertEqual(runner.driver.execute_script.call_count, 1)

    def test_failed_driver_click_cannot_be_reported_as_success(self):
        runner, element = self.runner(top=100)
        element.click.side_effect = RuntimeError("element click intercepted")
        with self.assertRaisesRegex(RuntimeError, "element click intercepted"):
            self.attempt(runner)
        element.click.assert_called_once_with()


class NativeAgentThinkingSetupTests(unittest.TestCase):
    def runner(self, journey):
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        runner.journey = journey
        runner.actor_ptid = "ptid:original"
        runner.provider_configuration_required = False
        runner.provider_key = ""
        runner.configure_provider = mock.Mock()
        runner.click_primary_navigation = mock.Mock()
        runner.wait_visible_element = mock.Mock()
        if journey == "computer-use":
            runner.tauri_driver = SimpleNamespace(
                launcher=SimpleNamespace(
                    metadata=SimpleNamespace(application_identity=None),
                ),
            )
            runner.runtime_binding = SimpleNamespace(
                native_adapter=SimpleNamespace(platform="linux"),
            )
            runner.journey_evidence = {}

        def harness(method, arguments=None, **kwargs):
            if method == "waitForIdleSessionRuntimes":
                return {"state": "ready", "actorId": runner.actor_ptid}
            if method == "setAgentThinkingMode":
                return dict(arguments)
            self.fail(f"Unexpected fixture action: {method}")

        runner.harness = mock.Mock(side_effect=harness)
        return runner

    def test_chat_suites_prepare_provider_neutral_original_agent(self):
        for area in (
            "profile", "models", "topics", "conversation", "layout",
            "workspace", "commands", "attribution",
        ):
            with self.subTest(area=area):
                runner = self.runner(f"chat-{area}")
                runner.navigate_and_configure()
                runner.harness.assert_called_with(
                    "setAgentThinkingMode", {"thinkingMode": "auto"},
                )

    def test_legacy_ownership_journey_retains_explicit_disabled_mode(self):
        runner = self.runner("attachment")
        runner.navigate_and_configure()
        runner.harness.assert_called_with(
            "setAgentThinkingMode", {"thinkingMode": "disabled"},
        )

    def test_direct_journey_keeps_its_original_thinking_owner(self):
        runner = self.runner("mcp-binding-revocation")
        runner.navigate_and_configure()
        self.assertEqual(runner.harness.call_args_list, [
            mock.call("waitForIdleSessionRuntimes", timeout=120),
        ])

    def test_live_workspace_journeys_prepare_supplied_provider_after_reset(self):
        for journey in ("workspace-read", "workspace-diff", "workspace-command", "computer-use"):
            with self.subTest(journey=journey):
                runner = self.runner(journey)
                runner.provider_key = "fixture-live-credential"
                runner.navigate_and_configure()
                runner.configure_provider.assert_called_once_with()
                self.assertEqual(runner.harness.call_args_list, [
                    mock.call("waitForIdleSessionRuntimes", timeout=120),
                ])

    def test_computer_use_reuses_navigation_provider_before_native_worker_check(self):
        from tooling.acceptance.gates.agent.computer_use_journey import run_computer_use
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner = self.runner("computer-use")
        runner.provider_key = "fixture-live-credential"
        runner.login = mock.Mock()
        runner.step = lambda name, operation: operation()
        original_harness = runner.harness

        def harness(method, arguments=None, **kwargs):
            if method == "getFoundationCapabilitySessions":
                return {"selectedStationSession": {
                    "ptid": runner.actor_ptid, "device_id": "device", "session_id": "session",
                }}
            return original_harness(method, arguments, **kwargs)

        runner.harness = mock.Mock(side_effect=harness)
        runner.invoke_readback_command = mock.Mock(return_value={"available": False})
        with self.assertRaisesRegex(JourneyError, "native worker or OS session is unavailable"):
            run_computer_use(runner)
        runner.configure_provider.assert_called_once_with()
        runner.invoke_readback_command.assert_called_once_with("agent_computer_use_status", {})

    def test_optional_key_preserves_existing_model_and_other_fixture_owners(self):
        for journey, key in (
            ("workspace-read", ""), ("workspace-diff", ""), ("workspace-command", ""),
            ("workspace-artifact", "fixture-live-credential"),
            ("mcp-binding-revocation", "fixture-live-credential"),
            ("chat-models", "fixture-live-credential"),
        ):
            with self.subTest(journey=journey, supplied=bool(key)):
                runner = self.runner(journey)
                runner.provider_key = key
                runner.navigate_and_configure()
                runner.configure_provider.assert_not_called()

    def test_chat_setup_rejects_unaccepted_thinking_mode(self):
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner = self.runner("chat-layout")
        runner.harness.side_effect = [
            {"state": "ready", "actorId": runner.actor_ptid},
            {"thinkingMode": "disabled"},
        ]
        with self.assertRaisesRegex(JourneyError, "thinking mode setup failed"):
            runner.navigate_and_configure()


class NativeAgentCanonicalStationTests(unittest.TestCase):
    def construct(self, journey, root, stack):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        profile = owner.approved_profile_for_journey(journey)
        station_url = "http://192.0.2.10:18280"
        manifest = {
            "profile": {"resolvedName": profile},
            "clients": [{
                "id": "alice", "gateway_port": 18001,
                "renderer_port": 18002, "webdriver_port": 18003,
                "storage_root": str(Path(root) / "storage"),
            }],
            "actorManifest": {},
            "source": {"commit": "a" * 40},
        }
        actor = {
            "actors": [{
                "accountRef": "station-account:alice@example.test",
                "ptid": "ptid:fixture",
            }],
            "credentialRefs": ["profile:CHAT_NATIVE_DEMO_PASSWORD"],
            "reset": {"authorized": True, "targetVerified": True},
        }
        profile_env = {
            "PT_DEV_PROFILE": profile, "CHAT_NATIVE_DEMO_PASSWORD": "fixture-password",
            "PT_AGENT_PROVIDER_ID": "fixture", "PT_AGENT_PROVIDER_API_KEY": "fixture-key",
            "PT_AGENT_DEFAULT_MODEL_ID": "fixture-model",
            "PT_AGENT_PROVIDER_BASE_URL": "http://192.0.2.11:18000",
        }
        stack.enter_context(mock.patch.dict(owner.os.environ, {
            "PT_ACCEPTANCE_RUNTIME_MANIFEST": str(Path(root) / "manifest.json"),
            "PT_ACCEPTANCE_RUNTIME_CELL": "desktop-linux-native",
        }))
        for name, result in (
            ("load_runtime_manifest", manifest),
            ("current_artifact_ref", mock.Mock()),
            ("require_runtime_service", {"endpoint": station_url}),
            ("load_json_artifact", actor),
            ("resolve_machine_profile_environment", (profile, None, None, profile_env)),
            ("report_c08_latency_debug", None),
        ):
            stack.enter_context(mock.patch.object(owner, name, return_value=result))
        stack.enter_context(mock.patch.object(owner.ArtifactRef, "from_dict"))
        stack.enter_context(mock.patch.object(owner.EvidenceStore, "from_environment"))
        return owner.AgentNativeJourney(journey), station_url

    def test_native_chat_launch_keeps_signed_origin_for_later_renewal(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        for area in (
            "profile", "models", "topics", "conversation", "layout",
            "workspace", "commands", "attribution",
        ):
            with self.subTest(area=area), tempfile.TemporaryDirectory() as root, ExitStack() as stack:
                proxy = stack.enter_context(mock.patch.object(owner.TcpFaultProxy, "from_url"))
                origin = stack.enter_context(mock.patch.object(owner, "ChatStationOrigin"))
                binding = stack.enter_context(mock.patch.object(owner, "resolve_native_desktop_runtime"))
                runner, station_url = self.construct(f"chat-{area}", root, stack)
                runner.start()
                self.assertEqual(runner.station_transport_url, station_url)
                self.assertEqual(runner.client_station_transport_url, station_url)
                self.assertIsNone(runner.proxy)
                proxy.assert_not_called()
                origin.assert_not_called()
                binding.return_value.create_bound_session.assert_called_once()

    def test_stream_fault_journey_retains_its_original_proxy(self):
        from tooling.acceptance.gates.agent import native_agent_runner as owner

        with tempfile.TemporaryDirectory() as root, ExitStack() as stack:
            proxy = stack.enter_context(mock.patch.object(owner.TcpFaultProxy, "from_url"))
            runner, station_url = self.construct("stream-resilience", root, stack)
            proxy.assert_called_once_with(station_url)
            self.assertIs(runner.proxy, proxy.return_value)


class NativeLiveProviderSetupTests(unittest.TestCase):
    def test_computer_use_receives_the_original_native_runtime_binding(self):
        from tooling.acceptance.provisioners.home_station import agent_native_requires_runtime_binding
        from tooling.acceptance.gates.agent.native_agent_runner import (
            GATE_BY_JOURNEY, DIRECT_DEVELOPMENT_JOURNEYS, RETAINED_DEVICE_JOURNEYS,
        )
        self.assertTrue(agent_native_requires_runtime_binding(GATE_BY_JOURNEY["computer-use"]))
        self.assertIn("computer-use", DIRECT_DEVELOPMENT_JOURNEYS)
        self.assertIn("computer-use", RETAINED_DEVICE_JOURNEYS)

    def runner(self, journey="workspace-diff"):
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        runner.journey = journey
        runner.provider_configuration_required = False
        runner.provider_id = "ark"
        runner.provider_key = "fixture-live-credential"
        runner.provider_base_url = "https://vendor.example/api/v3"
        runner.model_id = "original-model"
        model = {"providerId": runner.provider_id, "modelId": runner.model_id, "enabled": True}
        runner.harness = mock.Mock(return_value={"authorityModels": [model], "storeModels": [model]})
        return runner

    def test_live_workspace_setup_uses_restoring_dashboard_owner(self):
        for journey in (
            "first-turn", "workspace-read", "workspace-diff", "workspace-command",
            "workspace-artifact", "workspace-order", "computer-use",
        ):
            with self.subTest(journey=journey):
                runner = self.runner(journey)
                with mock.patch(
                    "tooling.acceptance.gates.agent.chat_dashboard_session.ChatDashboardSession",
                ) as owner:
                    dashboard = owner.return_value
                    runner.configure_provider()
                    owner.assert_called_once_with(runner)
                    dashboard.start.assert_called_once_with()
                    self.assertIs(runner.dashboard, dashboard)
                    dashboard.prepare_existing_live_provider.assert_called_once_with(
                        "ark", "fixture-live-credential", runner.provider_base_url,
                    )
                    dashboard.api.assert_not_called()
                    dashboard.grant_existing_model.assert_called_once_with("ark", "original-model")
                    runner.harness.assert_called_once_with("reconcileChatSuiteModelProjection")

    def test_existing_dashboard_is_retained_and_unavailable_projection_fails(self):
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner = self.runner("workspace-artifact")
        runner.dashboard = mock.Mock()
        runner.harness.return_value = {"authorityModels": [], "storeModels": []}
        with self.assertRaisesRegex(JourneyError, "live model is not selectable"):
            runner.configure_provider()
        runner.dashboard.start.assert_not_called()
        runner.dashboard.prepare_existing_live_provider.assert_called_once_with(
            "ark", "fixture-live-credential", runner.provider_base_url,
        )
        runner.dashboard.api.assert_not_called()

    def test_first_turn_without_a_supplied_key_only_grants_the_existing_model(self):
        runner = self.runner("first-turn")
        runner.provider_key = ""
        runner.dashboard = mock.Mock()
        runner.configure_provider()
        runner.dashboard.prepare_existing_live_provider.assert_not_called()
        runner.dashboard.grant_existing_model.assert_called_once_with("ark", "original-model")
        runner.harness.assert_called_once_with("reconcileChatSuiteModelProjection")

    def test_required_provider_journey_retains_its_original_setup(self):
        runner = self.runner("attachment")
        runner.provider_configuration_required = True
        runner.harness.return_value = {"configured": True}
        runner.configure_provider()
        runner.harness.assert_called_once_with("ensureProvider", {
            "providerId": "ark", "apiKey": "fixture-live-credential",
            "modelId": "original-model", "baseUrl": runner.provider_base_url,
        }, timeout=60)


class ClarificationFixtureCleanupTests(unittest.TestCase):
    def _assert_cancellation_before_deletion(self, journey, *, settled=False) -> None:
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        runner.journey = journey
        runner.driver = mock.Mock()
        runner.lifecycle_fixture_ids = ["owned-agent"]
        runner.chat_skill_fixture_ids = []
        runner.chat_mcp_fixture_names = []
        runner.chat_provider_fixture_ids = []
        runner.chat_provider_restore = {}
        runner.cli_provider_fixture = None
        runner.owned_workspace_object_refs = set()
        runner.journey_evidence = {"workspaceTurnSettled": settled}
        runner.station_readback = {}
        runner.visible_element_state = mock.Mock(return_value=None)
        cancelled = False
        deleted = False

        def harness(method, arguments, **kwargs):
            nonlocal cancelled
            if method == "cancelWorkspaceReadFixtureTurn":
                self.assertEqual(arguments, {"agentId": "owned-agent"})
                cancelled = True
                return {"turn_id": "owned-turn", "status": "cancelled"}
            return {}

        def command(name, arguments):
            nonlocal deleted
            if name == "agents_delete_preview":
                return {"scopeHash": "owned-scope"}
            if name == "agents_delete":
                if not cancelled:
                    raise RuntimeError("[ACTIVE_DEPENDENCY] conversation has active turns")
                self.assertEqual(arguments["expected_scope_hash"], "owned-scope")
                deleted = True
            return {}

        runner.harness = mock.Mock(side_effect=harness)
        runner.invoke_readback_command = mock.Mock(side_effect=command)
        runner.station_agent_absent = mock.Mock(
            side_effect=lambda agent_id: True if deleted else None,
        )
        failures = runner.cleanup_lifecycle_fixtures()
        self.assertEqual(failures, [])
        self.assertTrue(cancelled)
        self.assertTrue(deleted)
        self.assertEqual(runner.lifecycle_fixture_ids, [])

    def test_pending_clarification_is_cancelled_before_agent_deletion(self) -> None:
        self._assert_cancellation_before_deletion("clarification-restore")

    def test_conversation_suite_cancels_pending_question_before_agent_deletion(self) -> None:
        self._assert_cancellation_before_deletion("chat-conversation")

    def test_child_cleanup_runs_even_after_workspace_parent_is_settled(self) -> None:
        self._assert_cancellation_before_deletion("workspace-read", settled=True)


class AgentCoreLifecycleRunnerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = RUNNER.read_text(encoding="utf-8")
        cls.harness_source = HARNESS.read_text(encoding="utf-8")
        cls.tree = ast.parse(cls.source)
        cls.gate = json.loads(GATES.read_text(encoding="utf-8"))["gates"][
            "agent-core-lifecycle-native-e2e"
        ]
        cls.matrix_bytes = MATRIX.read_bytes()
        cls.matrix = json.loads(cls.matrix_bytes)

    def test_argparse_dispatches_core_lifecycle_to_the_registered_gate(self) -> None:
        self.assertIn(
            '"core-lifecycle": "agent-core-lifecycle-native-e2e"',
            self.source,
        )
        self.assertIn("runner.run_core_lifecycle()", self.source)
        self.assertIn('CORE_LIFECYCLE_PROFILE = "two"', self.source)
        self.assertIn(
            "self.approved_profile = approved_profile_for_journey(journey)",
            self.source,
        )
        self.assertEqual(
            self.gate["requiredRuntimeCells"],
            ["desktop-linux-native"],
        )

    def test_core_lifecycle_uses_the_explicit_native_runtime_cell(self) -> None:
        start = self.source.split("    def start(", 1)[1]
        start = start.split("    def seed_minimum_usable_actor_identity", 1)[0]
        self.assertIn(
            'cell_id = os.environ.get("PT_ACCEPTANCE_RUNTIME_CELL", "").strip()',
            start,
        )
        self.assertIn("if cell_id:", start)
        self.assertIn(
            "self.client_station_transport_url = canonical_origin",
            start,
        )
        self.assertIn(
            "self.chat_station_origin.activate(canonical_origin)",
            start,
        )
        self.assertIn(
            'if self.journey.startswith("chat-") and require_initial_route',
            start,
        )

    def test_http_chat_transport_retains_the_canonical_station_origin(self) -> None:
        initializer = self.source.split(
            "class AgentNativeJourney:",
            1,
        )[1].split("    def _load_runtime_manifest", 1)[0]

        self.assertIn(
            'if self.station_url.startswith("http://")',
            initializer,
        )
        self.assertIn(
            'and not journey.startswith("chat-")',
            initializer,
        )

    def test_core_lifecycle_binds_the_committed_direct_route_opaquely(
        self,
    ) -> None:
        resolver = self.source.split(
            "def active_direct_station_multiaddr(",
            1,
        )[1].split("MODEL_RUNTIME_CAPABILITY_IDS", 1)[0]
        self.assertIn('"active_station_peer_id"', resolver)
        self.assertIn('"active_route_id"', resolver)
        self.assertIn(
            'active_routes[0].get("route_type") == "direct"',
            resolver,
        )
        self.assertIn('"/p2p-circuit/" not in address', resolver)
        self.assertIn("len(direct_addresses) == 1", resolver)

        binding = self.source.split(
            "    def bind_direct_station_fault_route(self)",
            1,
        )[1].split("    def release_direct_station_fault_route", 1)[0]
        self.assertIn(
            'self.tauri_driver.invoke_app_result("station_list")',
            binding,
        )
        self.assertIn("TcpFaultProxy.from_multiaddr(direct_multiaddr)", binding)
        self.assertIn(
            "self.runtime_binding.create_transport_override(",
            binding,
        )
        self.assertIn(
            "self.runtime_binding.apply_verified_direct_route_override(",
            binding,
        )
        self.assertIn("self.direct_fault_proxy = proxy", binding)
        self.assertIn(
            "self.direct_station_transport_override = handle",
            binding,
        )
        self.assertNotIn("transport_override_endpoint(", binding)

    def test_topic_fault_waits_for_the_existing_load_owner_to_finish(self) -> None:
        fault = self.harness_source.split(
            "async prepareAgentTopicLoadFailure",
            1,
        )[1].split(
            "async getAgentTopicLoadState",
            1,
        )[0]
        idle_wait = fault.index(
            "!useAgentTopicStore.getState().loadingAgentIds[agentId]",
        )
        load = fault.index("await topicStore.loadTopicsForAgent(", idle_wait)
        self.assertLess(idle_wait, load)

    def test_core_lifecycle_does_not_require_provider_configuration(self) -> None:
        self.assertIn(
            '"minimum-usable-chat",',
            self.source,
        )
        self.assertIn(
            "if self.provider_configuration_required:",
            self.source,
        )
        lifecycle = self.source.split("    def run_core_lifecycle(self)", 1)[1]
        lifecycle = lifecycle.split("    def run_attachment(self)", 1)[0]
        self.assertNotIn('"configure_created_agent"', lifecycle)
        self.assertIn('"getCoreLifecycleAgentState"', lifecycle)
        self.assertNotIn('"getFoundationAgentState"', lifecycle)

    def test_retired_duplicate_and_default_entries_are_absent(self) -> None:
        for relative in (
            "apps/desktop/src/pages/SettingsPage.tsx",
            "apps/desktop/src/services/agent-service.ts",
            "apps/desktop/src/services/desktop_api.ts",
            "apps/desktop/src/store/agent.ts",
            "apps/desktop/src/store/settings.ts",
        ):
            source = (ROOT / relative).read_text(encoding="utf-8")
            with self.subTest(path=relative):
                self.assertNotIn("duplicateAgent", source)
                self.assertNotIn("setDefaultAgent", source)
                self.assertNotIn("agents_duplicate", source)
                self.assertNotIn("agents_set_default", source)

    def test_lifecycle_selectors_are_isolated_as_an_integration_contract(
        self,
    ) -> None:
        assignments = {
            node.targets[0].id: ast.literal_eval(node.value)
            for node in self.tree.body
            if isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id == "CORE_LIFECYCLE_SELECTORS"
        }
        selectors = assignments["CORE_LIFECYCLE_SELECTORS"]
        self.assertEqual(
            set(selectors),
            {
                "create",
                "row",
                "menu",
                "menu_action",
                "profile",
                "profile_any",
                "profile_back",
                "profile_title",
                "profile_saved",
                "session_start",
                "topic_error",
                "topic_retry",
                "composer",
                "confirm_delete",
            },
        )
        self.assertTrue(
            all(value.startswith("[data-pt-") for value in selectors.values())
        )
        self.assertEqual(
            selectors["confirm_delete"],
            '[data-pt-agent-delete-confirm="{agent_id}"]',
        )

    def test_agent_chat_primary_navigation_uses_native_button(self) -> None:
        helper = self.source.split(
            "    def click_primary_navigation(",
            1,
        )[1].split("    def set_input_value(", 1)[0]
        self.assertIn(
            """f'[data-pt-primary-nav="{page_id}"] button'""",
            helper,
        )
        scenario_sources = "\n".join(
            (
                (
                    ROOT
                    / "tooling/acceptance/gates/agent/chat_model_scenarios.py"
                ).read_text(encoding="utf-8"),
                (
                    ROOT
                    / "tooling/acceptance/gates/agent/chat_native_suite.py"
                ).read_text(encoding="utf-8"),
            )
        )
        self.assertNotIn('[data-pt-primary-nav="settings"] button', scenario_sources)
        self.assertNotIn('[data-pt-primary-nav="agent"] button', scenario_sources)
        self.assertIn(
            'click_primary_navigation("settings", "global Settings")',
            scenario_sources,
        )

    def test_input_helper_captures_value_before_blur_projection(self) -> None:
        helper = self.source.split(
            "    def set_input_value(",
            1,
        )[1].split("    def press_native_key(", 1)[0]

        accepted = helper.index("const acceptedValue = input.value;")
        blur = helper.index("input.blur();")
        self.assertLess(accepted, blur)
        self.assertIn("return { selector, value: acceptedValue };", helper)
        self.assertIn("return wait_until(", helper)
        self.assertIn("edit_visible_input,", helper)
        self.assertIn(".find(isRendered)", helper)
        self.assertIn(
            "input.scrollIntoView({ block: 'center', inline: 'nearest' });",
            helper,
        )

    def keyboard_runner(self, *, owned=True, focusable=True):
        from types import SimpleNamespace
        from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

        runner = AgentNativeJourney.__new__(AgentNativeJourney)
        button = object()
        state = {"expanded": True, "focused": False, "activations": 0}

        def execute(script, target):
            self.assertIs(target, button)
            if "getBoundingClientRect" in script:
                return {
                    "x": 100, "y": 50,
                    "viewportWidth": 800, "viewportHeight": 600, "devicePixelRatio": 1,
                }
            self.assertIn("candidate.focus(", script)
            state["focused"] = focusable
            return focusable

        def activate(*args, **kwargs):
            self.assertTrue(state["focused"])
            state["expanded"] = not state["expanded"]
            state["activations"] += 1

        def pointer_activate(*args, **kwargs):
            state["focused"] = True
            activate()

        adapter = mock.Mock()
        adapter.content_origin.return_value = (0, 0)
        adapter.window_stack_at_point.return_value = SimpleNamespace(
            error="", point_owned_by=lambda pid: owned and pid == 321,
        )
        adapter.post_mouse.side_effect = pointer_activate
        adapter.post_key.side_effect = activate
        runner.driver = mock.Mock(execute_script=mock.Mock(side_effect=execute))
        runner.driver.find_elements.return_value = [button]
        runner.tauri_driver = SimpleNamespace(process_id=321)
        runner.runtime_binding = SimpleNamespace(native_adapter=adapter)
        return runner, adapter, state

    def test_native_keyboard_activates_disclosure_once_without_pointer_click(self):
        from tooling.acceptance.drivers.native import NativeKey

        runner, adapter, state = self.keyboard_runner()
        runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        self.assertFalse(state["expanded"])
        self.assertEqual(state["activations"], 1)
        adapter.post_mouse.assert_not_called()
        adapter.post_key.assert_called_once_with(
            NativeKey.ENTER, modifiers=(), private_source=True,
        )
        adapter.activate_process.assert_not_called()

    def test_native_keyboard_keeps_the_registered_element_reference(self):
        from tooling.acceptance.drivers.native import NativeKey

        runner, _, _ = self.keyboard_runner()
        runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        runner.driver.find_elements.assert_called_once_with(
            "css selector", "[data-pt-agent-activity-toggle]",
        )
        geometry, focus = runner.driver.execute_script.call_args_list
        self.assertIs(geometry.args[1], focus.args[1])
        self.assertNotIn("element: candidate", geometry.args[0])

    def test_native_keyboard_rejects_another_actors_window_before_focusing(self):
        from tooling.acceptance.drivers.native import NativeKey
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner, adapter, state = self.keyboard_runner(owned=False)
        with self.assertRaisesRegex(JourneyError, "not owned by the Desktop actor"):
            runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        self.assertFalse(state["focused"])
        adapter.post_key.assert_not_called()

    def test_native_keyboard_rejects_unfocusable_control_without_posting_key(self):
        from tooling.acceptance.drivers.native import NativeKey
        from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

        runner, adapter, _ = self.keyboard_runner(focusable=False)
        with self.assertRaisesRegex(JourneyError, "did not receive focus"):
            runner.press_native_key(NativeKey.ENTER, selector="[data-pt-agent-activity-toggle]")
        adapter.post_key.assert_not_called()

    def test_agent_selection_filters_long_rails_through_product_search(self) -> None:
        helper = self.source.split(
            "    def filter_agent_rail(",
            1,
        )[1].split("    def select_agent_chat(", 1)[0]
        selection = self.source.split(
            "    def select_agent_chat(",
            1,
        )[1].split("    def lifecycle_station_state(", 1)[0]
        actions = self.source.split(
            "    def click_agent_action(",
            1,
        )[1].split("    def filter_agent_rail(", 1)[0]

        self.assertIn("agent.sidebar.searchAgents", helper)
        self.assertIn('data-pt-agent-rail="collapsed"', helper)
        self.assertIn('data-pt-panel-toggle-dock="left"', helper)
        self.assertIn('data-pt-agent-rail="expanded"', helper)
        self.assertIn("def ensure_expanded()", helper)
        self.assertIn(
            "self._visible_web_element(",
            helper,
        )
        self.assertIn(
            'wait_until(ensure_expanded, "expanded Agent rail")',
            helper,
        )
        self.assertNotIn('"expand Agent rail"', helper)
        self.assertIn("self.station_agent(agent_id)", helper)
        self.assertIn("self.set_input_value(", helper)
        self.assertIn("self.filter_agent_rail(agent_id)", selection)
        self.assertIn("self.filter_agent_rail(agent_id)", actions)
        self.assertNotIn("scrollIntoView", helper)

    def test_lifecycle_journey_covers_required_actions_and_negative_states(
        self,
    ) -> None:
        lifecycle = self.source.split("    def run_core_lifecycle(self)", 1)[1]
        lifecycle = lifecycle.split("    def run_attachment(self)", 1)[0]
        for step in (
            "create_agent_native_ui",
            "created_agent_listed",
            "select_baseline_agent",
            "edit_agent_name_native_ui",
            "create_second_agent_native_ui",
            "legacy_duplicate_default_cut_absent",
            "start_session_native_ui",
            "topic_load_fault_route_bound",
            "topic_load_fault_acknowledged",
            "topic_load_failure_visible",
            "retry_topic_load_native_ui",
            "topic_load_recovered",
            "topic_load_fault_route_released",
            "create_third_agent_native_ui",
            "delete_second_created_agent_native_ui",
            "deleted-selection.unavailable",
        ):
            with self.subTest(step=step):
                self.assertIn(step, lifecycle)
        self.assertIn("lifecycle_station_state(", lifecycle)
        self.assertIn("isinstance(conversations, list)", self.source)
        self.assertIn("isinstance(baseline_conversations, list)", lifecycle)
        click_support = self.source.split(
            "    def _visible_web_element(",
            1,
        )[1].split("    def set_input_value(", 1)[0]
        click_visible = click_support.split(
            "    def click_visible(",
            1,
        )[1].split("    def click_primary_navigation(", 1)[0]
        self.assertIn("def click_once()", click_visible)
        self.assertIn("return wait_until(click_once, description)", click_visible)
        self.assertNotIn("self.wait_visible_element(", click_visible)
        self.assertIn(
            'self.driver.find_elements("css selector", selector)',
            click_support,
        )
        self.assertIn("isinstance(state, dict)", click_support)
        self.assertIn('state.get("visible") is True', click_support)
        self.assertIn(
            'and (text is None or state.get("text") == text)',
            click_support,
        )
        self.assertIn("element.click()", click_visible)
        self.assertIn("if pointer_sequence:", click_visible)
        self.assertIn("new PointerEvent('pointerdown'", click_visible)
        self.assertIn("new MouseEvent('mousedown'", click_visible)
        self.assertIn("new MouseEvent('click'", click_visible)
        self.assertNotIn("element.click();", click_visible)
        self.assertIn("input.focus();", self.source)
        self.assertIn("self.station_agent_absent(agent_id)", self.source)
        self.assertIn("delete confirmation closure", self.source)
        self.assertIn("native roster removal", self.source)
        self.assertNotIn('click_agent_action(created_id, "clone")', lifecycle)
        self.assertNotIn('"set_default_agent_native_ui"', lifecycle)
        self.assertIn("empty session start persisted a phantom", lifecycle)
        self.assertIn("finally:\n            proxy.restore()", lifecycle)
        self.assertLess(
            lifecycle.index('"topic_load_fault_route_bound"'),
            lifecycle.index("proxy.cut()"),
        )
        self.assertLess(
            lifecycle.index("proxy.cut()"),
            lifecycle.index('"topic_load_fault_acknowledged"'),
        )
        self.assertLess(
            lifecycle.index('"topic_load_fault_acknowledged"'),
            lifecycle.index('"topic_load_failure_visible"'),
        )
        self.assertIn(
            '"Station transport rejection after topic fault",\n'
            "                    timeout=30,",
            lifecycle,
        )
        self.assertGreater(
            lifecycle.rindex(
                "self.runtime_binding.apply_verified_direct_route_override("
            ),
            lifecycle.index("proxy.restore()"),
        )
        self.assertNotIn(
            "self.runtime_binding.apply_transport_override(",
            lifecycle,
        )
        self.assertNotIn("foundationDirectProbe", lifecycle)
        for command in (
            "agents_list",
            "agents_get",
            "agents_get_selected",
        ):
            with self.subTest(command=command):
                self.assertIn(f'"{command}"', self.source)

    def test_gate_argv_and_reviewed_matrix_are_identical(self) -> None:
        self.assertEqual(self.gate["argv"], self.matrix["command_argv"])
        self.assertEqual(self.gate["environment"], self.matrix["environment"])
        self.assertEqual(self.matrix["runtime"]["profile"], "two")
        self.assertEqual(
            self.gate["runtime_matrix"],
            {
                "id": self.matrix["id"],
                "version": self.matrix["version"],
                "sha256": hashlib.sha256(self.matrix_bytes).hexdigest(),
                "expected_tuple_count": self.matrix["expected_tuple_count"],
                "expected_assertion_count": self.matrix[
                    "expected_assertion_count"
                ],
            },
        )

    def test_gate_requires_receiver_station_and_cleanup_evidence(self) -> None:
        self.assertEqual(
            self.gate["required_artifact_roles"],
            ["receiver-dom", "station-readback", "cleanup"],
        )
        self.assertIn('"evidence/receiver-dom.json"', self.source)
        self.assertIn('"evidence/station-readback.json"', self.source)
        self.assertIn('"evidence/cleanup.json"', self.source)

    def test_chat_suite_enters_agent_through_primary_navigation(self) -> None:
        navigation = self.source.split(
            "    def navigate_and_configure(",
            1,
        )[1].split(
            "    def runtime_snapshot(",
            1,
        )[0]
        self.assertIn(
            'self.click_primary_navigation("agent", "Agent workspace")',
            navigation,
        )
        self.assertIn(
            '"[data-pt-agent-composer]"',
            navigation,
        )
        self.assertIn(
            '"waitForIdleSessionRuntimes"',
            navigation,
        )
        self.assertIn(
            'idle_runtime.get("state") == "ready"',
            navigation,
        )
        self.assertNotIn('self.harness("navigateToAgent"', navigation)

    def test_cleanup_failure_cannot_hide_the_first_gate_failure(self) -> None:
        lifecycle_cleanup = self.source.split(
            "    def cleanup_lifecycle_fixtures(self)",
            1,
        )[1].split(
            "    def cleanup_minimum_usable_resources(self)",
            1,
        )[0]
        self.assertIn(
            'failures.append(f"Agent profile inspection: {error}")',
            lifecycle_cleanup,
        )
        self.assertIn(
            '"agents_delete"',
            lifecycle_cleanup,
        )
        self.assertNotIn(
            "self.delete_lifecycle_agent(agent_id)",
            lifecycle_cleanup,
        )

        suite = CHAT_SUITE.read_text(encoding="utf-8")
        cleanup = suite.split("        finally:", 1)[1].split(
            "        lifecycle =",
            1,
        )[0]
        self.assertIn("except Exception as cleanup_error:", cleanup)
        self.assertIn("if not failure:", cleanup)
        self.assertIn('failure = f"cleanup failed: {cleanup_failure}"', cleanup)
        self.assertIn('"status": "failed"', cleanup)


class AgentMinimumUsableChatRunnerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = RUNNER.read_text(encoding="utf-8")
        cls.harness_source = HARNESS.read_text(encoding="utf-8")
        cls.gate = json.loads(GATES.read_text(encoding="utf-8"))["gates"][
            "agent-minimum-usable-chat-native-e2e"
        ]

    def test_dedicated_native_journey_is_registered_without_matrix(self) -> None:
        self.assertIn(
            '"minimum-usable-chat": "agent-minimum-usable-chat-native-e2e"',
            self.source,
        )
        self.assertIn("runner.run_minimum_usable_chat()", self.source)
        self.assertIn("runner.seed_minimum_usable_actor_identity", self.source)
        self.assertEqual(
            self.gate["argv"],
            [
                "python3",
                "tooling/acceptance/gates/agent/native_agent_runner.py",
                "--journey",
                "minimum-usable-chat",
            ],
        )
        self.assertEqual(self.gate["environment"], "home-station")
        self.assertNotIn("runtime_matrix", self.gate)
        self.assertEqual(
            self.gate["required_artifact_roles"],
            ["receiver-dom", "station-readback", "cleanup"],
        )

    def test_journey_uses_one_real_direct_model_mcp_turn_and_restart(self) -> None:
        journey = self.source.split(
            "    def run_minimum_usable_chat(self)",
            1,
        )[1].split("    def conversation_readback", 1)[0]
        for step in (
            "start_direct_model_provider_fixture",
            "bridge_direct_model_provider_to_station",
            "native_capability_session_ready",
            "configure_select_bind_send_and_complete",
            "restart_native_client",
            "recover_agent_conversation_and_capability",
            "verify_mcp_process_cleanup",
        ):
            with self.subTest(step=step):
                self.assertIn(step, journey)
        self.assertIn('"runMcpLifecycleDevelopment"', journey)
        self.assertIn('"expectedAssistantResponse"', journey)
        self.assertIn("OpenAIProviderFixture(", journey)
        self.assertIn("RemoteProviderBridge(", journey)
        self.assertIn("expected_prepared_assertions", journey)
        self.assertIn("expected_recovered_assertions", journey)
        self.assertIn('prepared_tool_call.get("visible") is True', journey)
        self.assertIn(
            'restored_conversation.get("visible") is True',
            journey,
        )
        self.assertNotIn("agent_v2_gate.py", journey)

    def test_harness_requires_final_response_and_restart_readback(self) -> None:
        journey = self.harness_source.split(
            "async function prepareMcpLifecycleDevelopmentJourney(",
            1,
        )[1].split(
            "async function runMcpLifecycleDevelopmentJourney(",
            1,
        )[0]
        for assertion in (
            "directModelAgentSelected",
            "governedMcpInvocationSucceeded",
            "finalAssistantVisibleAndPersisted",
            "agentAndDirectModelSurvivedRestart",
            "conversationAndFinalReplySurvivedRestart",
        ):
            with self.subTest(assertion=assertion):
                self.assertIn(assertion, journey)
        self.assertIn("state.assistantMessageId", journey)
        self.assertIn("state.assistantContentHash", journey)
        self.assertIn("state.expectedAssistantResponse", journey)
        self.assertIn("'acceptance-minimum-usable-restart'", journey)
        self.assertIn("const toolCallVisible = () => Boolean(", journey)


class AgentCliProviderPrimaryRunnerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = RUNNER.read_text(encoding="utf-8")
        cls.harness_source = HARNESS.read_text(encoding="utf-8")
        cls.gate = json.loads(GATES.read_text(encoding="utf-8"))["gates"][
            "agent-cli-provider-primary-native-e2e"
        ]
        cls.matrix_bytes = CLI_MATRIX.read_bytes()
        cls.matrix = json.loads(cls.matrix_bytes)

    def test_cli_provider_dispatches_without_http_provider_configuration(
        self,
    ) -> None:
        self.assertIn(
            '"cli-provider": "agent-cli-provider-primary-native-e2e"',
            self.source,
        )
        self.assertIn('CLI_PROVIDER_PROFILE = "two"', self.source)
        self.assertIn('"minimum-usable-chat",', self.source)
        self.assertIn("runner.run_cli_provider()", self.source)

    def test_cli_provider_journey_covers_primary_flow_and_restart(self) -> None:
        journey = self.source.split("    def run_cli_provider(self)", 1)[1]
        journey = journey.split("    def conversation_readback", 1)[0]
        for step in (
            "discover_create_and_open_empty_topic",
            "send_stream_and_persist",
            "restart_native_client",
            "restore_station_conversation_after_restart",
            "typed_failure_without_fabricated_completion",
            "cleanup_cli_provider_fixture",
        ):
            with self.subTest(step=step):
                self.assertIn(step, journey)
        for method in (
            "prepareCliProviderPrimary",
            "executeCliProviderPrimary",
            "restoreCliProviderPrimary",
            "executeCliProviderFailure",
            "cleanupCliProviderPrimary",
        ):
            with self.subTest(method=method):
                self.assertIn(method, journey)
        self.assertIn("cleanupCliProviderPrimaryResidue", self.source)
        self.assertIn('"agent.cli-provider.stream.delta-observed"', journey)
        self.assertIn('"agent.cli-provider.restart.restored"', journey)
        self.assertIn('"agent.cli-provider.failure.typed-visible"', journey)
        self.assertIn(
            '"agent.cli-provider.failure.no-fabricated-completion"',
            journey,
        )
        self.assertIn('prepared_receiver.get("messageCount", -1)', journey)
        self.assertIn('prepared_station.get("messageCount", -1)', journey)
        self.assertNotIn('get("messageCount") or -1', journey)
        self.assertNotIn("PT_AGENT_PROVIDER_API_KEY", journey)
        self.assertIn("CLI_FAILURE_PROVIDER_ID = 'codex-cli'", self.harness_source)
        self.assertIn("cli_binary_missing", self.harness_source)

    def test_state_preserving_restart_does_not_require_the_initial_route(
        self,
    ) -> None:
        start = self.source.split("    def start(", 1)[1]
        start = start.split("    def restart_native_runtime", 1)[0]
        restart = self.source.split("    def restart_native_runtime", 1)[1]
        restart = restart.split("    def login", 1)[0]
        self.assertIn("require_initial_route: bool = True", start)
        self.assertIn("if require_initial_route and self.journey not in DIRECT_DEVELOPMENT_JOURNEYS:", start)
        self.assertIn("self.tauri_driver.wait_for_ready()", start)
        self.assertIn("self.tauri_driver.wait_for_acceptance_harness()", start)
        self.assertIn("self.start(require_initial_route=False)", restart)
        self.assertNotIn("self.start()", restart)

    def test_cli_provider_fixture_uses_automatic_thinking_negotiation(self) -> None:
        preparation = self.harness_source.split(
            "async function prepareCliProviderPrimaryJourney",
            1,
        )[1].split(
            "async function executeCliProviderPrimaryTurn",
            1,
        )[0]
        self.assertIn("thinkingMode: 'auto'", preparation)
        self.assertNotIn("thinkingMode: 'disabled'", preparation)

    def test_cli_provider_failure_fixture_cleans_all_stale_residue_first(
        self,
    ) -> None:
        failure = self.harness_source.split(
            "async function executeCliProviderFailureJourney",
            1,
        )[1].split(
            "async function restoreCliProviderPrimaryJourney",
            1,
        )[0]
        self.assertLess(
            failure.index("cleanupCliProviderPrimaryResidue("),
            failure.index("api.getProvider(CLI_FAILURE_PROVIDER_ID)"),
        )
        self.assertIn("sampleId,\n    priorSelection,", failure)
        self.assertIn(
            "agent.acceptance.cliFailureFixtureCleanupFailed",
            failure,
        )

        cleanup = self.harness_source.split(
            "async function cleanupCliProviderPrimaryResidue",
            1,
        )[1].split(
            "export function installAcceptanceHarness",
            1,
        )[0]
        self.assertIn("const prefix = 'cli-primary-'", cleanup)
        self.assertIn("candidate.name !== preservedAgentName", cleanup)
        self.assertIn(
            "model.id.startsWith('acceptance-missing-')",
            cleanup,
        )
        self.assertIn(
            "if (Number(provider.version ?? 0) > 0)",
            cleanup,
        )
        self.assertNotIn("ownsFailureModel", cleanup)

    def test_cli_provider_gate_and_reviewed_matrix_are_identical(self) -> None:
        self.assertEqual(self.gate["argv"], self.matrix["command_argv"])
        self.assertEqual(self.gate["environment"], self.matrix["environment"])
        self.assertEqual(self.matrix["runtime"]["profile"], "two")
        self.assertEqual(
            self.gate["runtime_matrix"],
            {
                "id": self.matrix["id"],
                "version": self.matrix["version"],
                "sha256": hashlib.sha256(self.matrix_bytes).hexdigest(),
                "expected_tuple_count": self.matrix["expected_tuple_count"],
                "expected_assertion_count": self.matrix[
                    "expected_assertion_count"
                ],
            },
        )
        self.assertEqual(
            self.gate["required_artifact_roles"],
            ["receiver-dom", "station-readback", "cleanup"],
        )


if __name__ == "__main__":
    unittest.main()
