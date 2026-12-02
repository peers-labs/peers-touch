from __future__ import annotations

import ast
import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
RUNNER = ROOT / "tooling" / "acceptance" / "gates" / "agent" / "native_agent_runner.py"
GATE_CATALOG = ROOT / "tooling" / "acceptance" / "gates.yaml"
HARNESS = ROOT / "apps" / "desktop" / "src" / "acceptance" / "agent" / "harness.ts"
AGENT_PAGE_DESCRIPTOR = (
    ROOT / "apps" / "desktop" / "src" / "pages" / "AgentChatPage.descriptor.tsx"
)
CAPABILITY_SUPERVISOR = (
    ROOT
    / "apps"
    / "desktop"
    / "src-tauri"
    / "src"
    / "application"
    / "desktop_executor_worker"
    / "supervisor.rs"
)
DESKTOP_APP_SCRIPT = ROOT / "tooling" / "scripts" / "dev-desktop-app.sh"
AGENT_CAPABILITY_RUNTIME = (
    ROOT / "apps" / "desktop" / "src" / "runtimes" / "agentCapabilityRuntime.ts"
)
DESKTOP_WEB_MAIN = ROOT / "apps" / "desktop" / "src" / "main.tsx"
DESKTOP_APP = ROOT / "apps" / "desktop" / "src" / "App.tsx"
IDENTITY_RUNTIME = (
    ROOT / "apps" / "desktop" / "src" / "kernel" / "identityRuntime.ts"
)
DESKTOP_MAIN = ROOT / "apps" / "desktop" / "src-tauri" / "src" / "main.rs"
DESKTOP_AUTH_COMMANDS = (
    ROOT
    / "apps"
    / "desktop"
    / "src-tauri"
    / "src"
    / "interface"
    / "tauri_commands"
    / "auth.rs"
)
FOUNDATION_RUNTIME_CLIENT = (
    ROOT
    / "tooling"
    / "acceptance"
    / "gates"
    / "agent"
    / "foundation_runtime_client.py"
)
FOUNDATION_SCENARIO_RUNNER = (
    ROOT
    / "tooling"
    / "acceptance"
    / "gates"
    / "agent"
    / "foundation_scenario_runner.py"
)
TCP_FAULT_PROXY = (
    ROOT
    / "tooling"
    / "acceptance"
    / "gates"
    / "agent"
    / "tcp_fault_proxy.py"
)
HOME_STATION_PROVISIONER = (
    ROOT / "tooling" / "acceptance" / "provisioners" / "home_station.py"
)
DESKTOP_HTTP_GATEWAY = (
    ROOT / "apps" / "desktop" / "src-tauri" / "src" / "interface" / "http_gateway" / "mod.rs"
)
DESKTOP_RUNTIME_EVIDENCE = (
    ROOT
    / "apps"
    / "desktop"
    / "src-tauri"
    / "src"
    / "application"
    / "runtime_evidence.rs"
)
DESKTOP_API = ROOT / "apps" / "desktop" / "src" / "services" / "desktop_api.ts"
DESKTOP_INDEX = ROOT / "apps" / "desktop" / "index.html"
DESKTOP_ASSISTANT_MESSAGE = (
    ROOT
    / "apps"
    / "desktop"
    / "src"
    / "components"
    / "messages"
    / "AssistantMessage.tsx"
)
DESKTOP_CHAT_INPUT = ROOT / "apps" / "desktop" / "src" / "components" / "ChatInput.tsx"
DESKTOP_APP_RUNTIME = (
    ROOT / "apps" / "desktop" / "src" / "services" / "appRuntime.ts"
)
DESKTOP_APP_RUNTIME_HOOK = (
    ROOT / "apps" / "desktop" / "src" / "hooks" / "useAppRuntime.ts"
)
DESKTOP_AGENT_TOPIC_RUNTIME = (
    ROOT / "apps" / "desktop" / "src" / "runtimes" / "agentTopicRuntime.ts"
)
DESKTOP_TOOL_RUNTIME = (
    ROOT / "apps" / "desktop" / "src" / "runtimes" / "toolRuntime.ts"
)
DESKTOP_CHAT_STORE = ROOT / "apps" / "desktop" / "src" / "store" / "chat.ts"
SHARED_AGENT_CHAT_CACHE = (
    ROOT / "packages" / "client-chat-core" / "src" / "agentChatCache.ts"
)
DESKTOP_CONTRACTS = ROOT / "apps" / "desktop" / "src-tauri" / "src" / "contracts.rs"
DESKTOP_AGENT_TURN = (
    ROOT
    / "apps"
    / "desktop"
    / "src-tauri"
    / "src"
    / "application"
    / "agent_turn"
    / "mod.rs"
)
DESKTOP_AGENT_CRUD = (
    ROOT / "apps" / "desktop" / "src-tauri" / "src" / "application" / "agents" / "mod.rs"
)
DESKTOP_AGENT_COMMANDS = (
    ROOT
    / "apps"
    / "desktop"
    / "src-tauri"
    / "src"
    / "interface"
    / "tauri_commands"
    / "agents.rs"
)
DESKTOP_AUTH_SERVICE = (
    ROOT / "apps" / "desktop" / "src-tauri" / "src" / "application" / "auth" / "service.rs"
)


class AgentNativeRunnerStaticTest(unittest.TestCase):
    def setUp(self) -> None:
        self.source = RUNNER.read_text(encoding="utf-8")
        self.tree = ast.parse(self.source)

    def test_runner_file_exists(self) -> None:
        self.assertTrue(RUNNER.is_file(), f"{RUNNER} must exist")

    def test_runner_uses_canonical_tauri_driver(self) -> None:
        imports = {
            alias.name
            for node in ast.walk(self.tree)
            if isinstance(node, ast.ImportFrom)
            and node.module == "tooling.acceptance.drivers.tauri"
            for alias in node.names
        }
        self.assertTrue({"LocalTauriLauncher", "TauriSession"} <= imports)
        self.assertIn("self.tauri_driver = TauriSession(", self.source)
        self.assertIn("LocalTauriLauncher(", self.source)
        self.assertNotIn('["make", "desktop"]', self.source)
        self.assertNotIn("subprocess.Popen", self.source)
        self.assertIn("PT_DESKTOP_E2E", self.source)
        self.assertIn("log_path=self.desktop_log", self.source)

    def test_runner_does_not_invent_env_vars(self) -> None:
        forbidden = ["AGENT_E2E_STATION_URL", "AGENT_E2E_EMAIL", "AGENT_E2E_PASSWORD"]
        for var in forbidden:
            with self.subTest(var=var):
                self.assertNotIn(var, self.source)

    def test_runner_has_no_default_identity_or_station(self) -> None:
        self.assertNotIn("alice@p.t", self.source)
        self.assertNotIn('DEFAULT_PASSWORD = "1"', self.source)
        self.assertNotIn("10.37.", self.source)

    def test_runner_enables_e2e_feature(self) -> None:
        self.assertIn("PT_DESKTOP_E2E", self.source)

    def test_chat_scenarios_use_process_targeted_native_special_keys(self) -> None:
        self.assertIn("def press_native_key(", self.source)
        self.assertIn(
            "self.runtime_binding.native_adapter.post_key_to_process(",
            self.source,
        )
        scenario_root = RUNNER.parent
        for path in sorted(scenario_root.glob("chat_*_scenarios.py")):
            source = path.read_text(encoding="utf-8")
            with self.subTest(path=path.name):
                self.assertNotIn("selenium.webdriver.common.keys", source)
                self.assertNotIn("Keys.", source)

    def test_chat_model_fixtures_use_protojson_capability_config(self) -> None:
        self.assertIn("def model_capability_config(", self.source)
        self.assertIn('return {"flags": dict(flags)}', self.source)
        for filename in (
            "chat_profile_scenarios.py",
            "chat_model_scenarios.py",
            "chat_conversation_scenarios.py",
            "chat_native_suite.py",
        ):
            source = (RUNNER.parent / filename).read_text(encoding="utf-8")
            with self.subTest(filename=filename):
                tree = ast.parse(source)
                calls = [
                    node for node in ast.walk(tree)
                    if isinstance(node, ast.Call)
                ]
                if filename in ("chat_profile_scenarios.py", "chat_model_scenarios.py"):
                    self.assertTrue(any(
                        isinstance(node.func, ast.Name)
                        and node.func.id == "model_capability_config"
                        for node in calls
                    ))
                else:
                    # Extraction moved model creation into the original fixture
                    # owner. Consumers must call that owner, never write a raw
                    # capability dictionary of their own.
                    module, symbol = (
                        ("chat_profile_scenarios", "prepare_prompt_fixture")
                        if filename == "chat_native_suite.py"
                        else ("chat_model_scenarios", "select_model")
                    )
                    self.assertTrue(any(
                        isinstance(node, ast.ImportFrom)
                        and node.module == f"tooling.acceptance.gates.agent.{module}"
                        and any(alias.name == symbol for alias in node.names)
                        for node in ast.walk(tree)
                    ))
                    self.assertTrue(any(
                        isinstance(node.func, ast.Name) and node.func.id == symbol
                        for node in calls
                    ))
                    self.assertFalse(any(
                        isinstance(node, ast.Constant) and node.value == "model_add"
                        for node in ast.walk(tree)
                    ))
                self.assertNotIn('"function_call"', source)
                self.assertNotIn('"vision"', source)
        from tooling.acceptance.gates.agent.native_agent_runner import model_capability_config
        flags = {"text-input": True, "streaming": False}
        self.assertEqual(model_capability_config(flags), {"flags": flags})

    def test_chat_roster_menu_anchor_accepts_both_vertical_placements(self) -> None:
        source = (RUNNER.parent / "chat_roster_scenarios.py").read_text(
            encoding="utf-8",
        )

        self.assertIn("const isViewportVisible = (element) =>", source)
        self.assertIn(".find(isViewportVisible)", source)
        self.assertIn("trigger.top - menu.bottom", source)
        self.assertIn("menu.top - trigger.bottom", source)
        self.assertIn('geometry.get("horizontalGap", 1000) <= 12', source)
        self.assertIn('geometry.get("verticalGap", 1000) <= 12', source)
        self.assertNotIn(
            'abs(geometry["trigger"]["y"] - geometry["menu"]["y"])',
            source,
        )

    def test_visible_element_helpers_reject_offscreen_portals(self) -> None:
        for helper in ("visible_element_state", "_visible_web_element", "set_input_value"):
            node = next(
                node for node in ast.walk(self.tree)
                if isinstance(node, ast.FunctionDef) and node.name == helper
            )
            source = ast.get_source_segment(self.source, node)
            for viewport_edge in (
                "rect.right > 0",
                "rect.bottom > 0",
                "rect.left < window.innerWidth",
                "rect.top < window.innerHeight",
            ):
                with self.subTest(helper=helper, viewport_edge=viewport_edge):
                    self.assertIn(viewport_edge, source)
        for consumer, owner in (
            ("wait_visible_element", "self.visible_element_state("),
            ("click_visible", "self._visible_web_element("),
        ):
            node = next(
                node for node in ast.walk(self.tree)
                if isinstance(node, ast.FunctionDef) and node.name == consumer
            )
            self.assertIn(owner, ast.get_source_segment(self.source, node))

    def test_profile_prompt_targets_only_viewport_composer(self) -> None:
        source = (RUNNER.parent / "chat_profile_scenarios.py").read_text(
            encoding="utf-8",
        )
        start = source.index("def consume_documents(")
        end = source.index("def empty_document(", start)
        consumption = source[start:end]
        selection = source[
            source.index("def select_prompt_fixture_model("):start
        ]

        self.assertIn(
            'reconciled = runner.harness("reconcileChatSuiteModelProjection")',
            selection,
        )
        self.assertIn('reconciled.get("reconciled") is True', selection)
        self.assertIn('expected_model in authority_models', selection)
        self.assertIn('reconciled.get("storeError") is None', selection)
        self.assertIn('expected_model in store_models', selection)
        self.assertIn(
            "const composer = [...document.querySelectorAll('[data-pt-agent-composer]')]",
            selection,
        )
        self.assertIn("'[data-pt-agent-model-picker]'", selection)
        self.assertIn("].find(isViewportVisible)", selection)
        self.assertIn("candidate.dataset.ptAgentModelProvider", selection)
        self.assertIn("candidate.dataset.ptAgentModelId", selection)
        self.assertIn("target?.scrollIntoView", selection)
        self.assertIn("model_selector", selection)
        self.assertLess(
            consumption.index("select_prompt_fixture_model("),
            consumption.index("runner.set_input_value("),
        )
        self.assertIn("start_new_topic=True", consumption)
        self.assertIn('runner.set_input_value(', consumption)
        self.assertNotIn(
            "document.querySelector('[data-pt-agent-composer]')",
            selection + consumption,
        )
        self.assertNotIn("candidate.querySelector('span[title]')", selection)
        self.assertNotIn("driver.find_element(", selection + consumption)

    def test_chat_suite_reconcile_exposes_model_authority_and_store(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        start = source.index("async reconcileChatSuiteModelProjection()")
        end = source.index(
            "async reconcileChatSuiteRosterProjection()",
            start,
        )
        reconcile = source[start:end]

        self.assertIn("const authority = await api.listAvailableModels()", reconcile)
        self.assertIn("await useAgentStore.getState().loadModels()", reconcile)
        self.assertIn("authorityModels: projectModels(authority.models)", reconcile)
        self.assertIn(
            "storeModels: projectModels(agentState.availableModels)",
            reconcile,
        )
        self.assertIn("storeError: agentState.error", reconcile)
        self.assertIn("providerId: model.provider_id", reconcile)
        self.assertIn("modelId: model.id", reconcile)
        self.assertNotIn("reconcileRuntime('agent-capability'", reconcile)
        self.assertNotIn("reconcileRuntime('agent-topic'", reconcile)

    def test_runner_cleans_up_process_and_driver(self) -> None:
        self.assertIn("self.tauri_driver.stop()", self.source)
        self.assertNotIn("os.killpg", self.source)
        self.assertIn("shutil.rmtree(self.run_root", self.source)
        self.assertNotIn("shutil.rmtree(self.storage_root", self.source)
        self.assertIn("self.desktop_log_bytes", self.source)
        self.assertIn("content = session.log_path.read_bytes()[-1_000_000:]", self.source)
        self.assertIn("portsReleased", self.source)
        self.assertIn("storageReleased", self.source)

    def test_implemented_native_journeys_use_bounded_argv_launch(self) -> None:
        gates = json.loads(
            GATE_CATALOG.read_text(encoding="utf-8"),
        )["gates"]
        expected = {
            "agent-native-turn-e2e": [
                "python3",
                "tooling/acceptance/gates/agent/native_agent_runner.py",
            ],
            "agent-stream-resilience-e2e": [
                "python3",
                "tooling/acceptance/gates/agent/native_agent_runner.py",
                "--journey",
                "stream-resilience",
            ],
            "agent-attachment-e2e": [
                "python3",
                "tooling/acceptance/gates/agent/native_agent_runner.py",
                "--journey",
                "attachment",
            ],
        }
        for gate_id, argv in expected.items():
            with self.subTest(gate_id=gate_id):
                self.assertEqual(gates[gate_id]["argv"], argv)
                self.assertNotIn("command", gates[gate_id])

    def test_runner_emits_evidence_report(self) -> None:
        self.assertIn("ArtifactSession", self.source)
        self.assertNotIn("REPORTS_DIR", self.source)
        self.assertIn("agent-native-journey.json", self.source)
        self.assertIn(
            '"artifactKind": "acceptance-gate-evidence-report"',
            self.source,
        )
        self.assertNotIn('"artifactKind": "agent-native-journey-report"', self.source)
        self.assertIn("startedAt", self.source)
        self.assertIn("completedAt", self.source)

    def test_runner_consumes_provisioned_runtime(self) -> None:
        self.assertIn("PT_ACCEPTANCE_RUNTIME_MANIFEST", self.source)
        self.assertIn("load_runtime_manifest", self.source)
        self.assertIn(
            'APPROVED_PROFILE = os.environ.get("PT_ACCEPTANCE_APPROVED_PROFILE", "one")',
            self.source,
        )

    def test_runner_dispatches_stream_resilience(self) -> None:
        self.assertIn('"stream-resilience": "agent-stream-resilience-e2e"', self.source)
        self.assertIn("parser.add_argument(", self.source)
        self.assertIn("runner.run_stream_resilience()", self.source)

    def test_runner_dispatches_attachment_through_foundation_oracle(self) -> None:
        self.assertIn('"attachment": "agent-attachment-e2e"', self.source)
        self.assertIn("runner.run_attachment()", self.source)
        self.assertIn('("AS-F05", "attachment_admission")', self.source)
        self.assertIn(
            '("BASE-ATTACHMENT_REJECTED", "attachment_rejection_surface")',
            self.source,
        )
        self.assertIn("assert_group_one_capture(", self.source)
        self.assertIn('"attachment-evidence"', self.source)

    def test_runner_uses_canonical_station_service_and_profile_credentials(
        self,
    ) -> None:
        self.assertIn("require_runtime_service(", self.source)
        self.assertIn("resolve_machine_profile_environment(REPO_ROOT)", self.source)
        self.assertNotIn("active_profile = (", self.source)
        self.assertNotIn('self.runtime_manifest.get("station")', self.source)
        self.assertIn('"CHAT_NATIVE_DEMO_PASSWORD"', self.source)
        self.assertIn('"PT_AGENT_PROVIDER_API_KEY"', self.source)

    def test_runner_binds_station_through_harness_before_login(self) -> None:
        configure_method = self.source.index("def configure_station(")
        configure_call = self.source.index(
            'self.harness(\n            "configureStation"',
            configure_method,
        )
        active_url_assertion = self.source.index(
            'result.get("activeUrl")',
            configure_call,
        )
        online_assertion = self.source.index(
            'result.get("online") is True',
            active_url_assertion,
        )
        peer_id_assertion = self.source.index(
            'result.get("peerIdAvailable") is True',
            online_assertion,
        )
        transport_health_step = self.source.index(
            '"station_transport_health",\n'
            "                runner.verify_station_transport_health,"
        )
        configure_step = self.source.index(
            'runner.step("configure_active_station", runner.configure_station)'
        )
        journey_dispatch = self.source.index(
            'if journey_name == "stream-resilience":',
            configure_step,
        )

        self.assertLess(configure_call, active_url_assertion)
        self.assertLess(active_url_assertion, online_assertion)
        self.assertLess(online_assertion, peer_id_assertion)
        self.assertLess(transport_health_step, configure_step)
        self.assertLess(configure_step, journey_dispatch)
        self.assertIn(
            '{"stationUrl": self.client_station_transport_url}',
            self.source,
        )
        self.assertNotIn("stations.json", self.source)
        self.assertNotIn("stationSetActive", self.source)
        self.assertNotIn("stationAdd(", self.source)

    def test_http_fault_transport_excludes_direct_development_journeys(self) -> None:
        tree = ast.parse(self.source)
        proxy = next(
            node.value for node in ast.walk(tree)
            if isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Attribute) and target.attr == "proxy"
                    for target in node.targets)
            and isinstance(node.value, ast.IfExp)
        )
        expected = ast.parse(
            'self.station_url.startswith("http://") '
            'and not journey.startswith("chat-") '
            'and journey not in DIRECT_DEVELOPMENT_JOURNEYS',
            mode="eval",
        ).body
        self.assertEqual(ast.dump(proxy.test), ast.dump(expected))
        condition = compile(ast.Expression(proxy.test), "<proxy-admission>", "eval")
        for url, journey, expected_result in (
            ("http://station", "stream", True),
            ("https://station", "stream", False),
            ("http://station", "direct", False),
            ("http://station", "chat-models", False),
        ):
            with self.subTest(url=url, journey=journey):
                self.assertEqual(eval(condition, {
                    "self": type("Station", (), {"station_url": url})(),
                    "journey": journey,
                    "DIRECT_DEVELOPMENT_JOURNEYS": {"direct"},
                }), expected_result)
        self.assertIn(
            "self.proxy.url if self.proxy is not None else self.station_url",
            self.source,
        )
        self.assertIn(
            "TcpFaultProxy.from_multiaddr(direct_multiaddr)",
            self.source,
        )
        self.assertIn(
            "self.runtime_binding.apply_verified_direct_route_override(",
            self.source,
        )
        self.assertNotIn('"PT_STATION_URL": self.proxy.url', self.source)
        self.assertIn(
            'require(proxy is not None, "stream resilience requires a fault proxy")',
            self.source,
        )

    def test_home_station_provisions_supported_agent_journeys(self) -> None:
        source = HOME_STATION_PROVISIONER.read_text(encoding="utf-8")
        for gate_id in (
            "agent-attachment-e2e",
            "agent-core-lifecycle-native-e2e",
            "agent-stream-resilience-e2e",
        ):
            with self.subTest(gate_id=gate_id):
                self.assertIn(f'"{gate_id}": ("alice",)', source)
                self.assertIn(f'"{gate_id}",', source)
        self.assertIn(
            '"agent-minimum-usable-chat-native-e2e": ("charlie",)',
            source,
        )
        self.assertIn("AGENT_MINIMUM_USABLE_CHAT_GATE,", source)
        self.assertIn("def _agent_native_manifest(", source)
        self.assertIn(
            'credential_ref="profile:CHAT_NATIVE_DEMO_PASSWORD"',
            source,
        )

    def test_runner_injects_transport_fault(self) -> None:
        proxy_source = TCP_FAULT_PROXY.read_text(encoding="utf-8")
        self.assertIn(
            "from tooling.acceptance.gates.agent.tcp_fault_proxy "
            "import TcpFaultProxy",
            self.source,
        )
        self.assertIn("class TcpFaultProxy", proxy_source)
        self.assertIn("except socket.timeout:", proxy_source)
        self.assertIn("cut_station_transport", self.source)
        self.assertIn("restore_station_transport", self.source)
        self.assertIn("reconciling_visible", self.source)

    def test_runner_proves_identity_boundary_and_station_readback(self) -> None:
        self.assertIn("logout_during_active_turn", self.source)
        self.assertIn("auth_gate_isolated", self.source)
        self.assertIn("station_identity_boundary_readback", self.source)
        self.assertIn("station_replay_readback", self.source)

    def test_runner_uses_acceptance_harness(self) -> None:
        self.assertIn("__PT_ACCEPTANCE__", self.source)
        self.assertIn("agent", self.source)

    def test_runner_waits_for_harness(self) -> None:
        self.assertIn("__PT_ACCEPTANCE__", self.source)
        runtime_started = self.source.index(
            "self.driver = self.tauri_driver.start()"
        )
        renderer_ready = self.source.index(
            "self.tauri_driver.wait_for_ready()",
            runtime_started,
        )
        harness_ready = self.source.index(
            "self.tauri_driver.wait_for_acceptance_harness()",
            renderer_ready,
        )
        agent_namespace = self.source.index(
            "window.__PT_ACCEPTANCE__?.agent",
            harness_ready,
        )

        self.assertLess(runtime_started, renderer_ready)
        self.assertLess(renderer_ready, harness_ready)
        self.assertLess(harness_ready, agent_namespace)
        self.assertNotIn(
            "self.driver.set_script_timeout(DEFAULT_TIMEOUT)",
            self.source,
        )

    def test_runner_has_step_telemetry(self) -> None:
        self.assertIn("def step(", self.source)
        self.assertIn("durationMs", self.source)

    def test_no_fixed_sleep_in_runner(self) -> None:
        self.assertNotIn("time.sleep(", self.source)

    def test_runner_delegates_selenium_ownership_to_tauri_driver(self) -> None:
        for node in ast.walk(ast.parse(self.source)):
            if isinstance(node, ast.Import):
                self.assertFalse(any(alias.name.startswith("selenium") for alias in node.names))
            if isinstance(node, ast.ImportFrom) and (node.module or "").startswith("selenium"):
                self.assertEqual(node.module, "selenium.webdriver.common.by")
                self.assertEqual([(alias.name, alias.asname) for alias in node.names], [("By", None)])
        self.assertNotIn("webdriver.Remote", self.source)
        self.assertIn("TauriSession", self.source)


class AgentHarnessStaticTest(unittest.TestCase):
    def setUp(self) -> None:
        self.assertTrue(HARNESS.is_file(), f"{HARNESS} must exist")
        self.source = HARNESS.read_text(encoding="utf-8")

    def test_foundation_idempotent_calls_retry_only_transport_fetch_errors(
        self,
    ) -> None:
        start = self.source.index(
            "function isTransientFoundationFetchError"
        )
        end = self.source.index(
            "function governedToolSettlementSucceeded",
            start,
        )
        poller = self.source[start:end]

        self.assertIn("errorName === 'TypeError'", poller)
        self.assertIn("errorName === 'RustCommandException'", poller)
        self.assertNotIn("error instanceof Error", poller)
        self.assertIn("'Failed to fetch'", poller)
        self.assertIn("catch (error)", poller)
        self.assertIn(
            "if (!isTransientFoundationFetchError(error)) throw error;",
            poller,
        )
        self.assertIn(
            "const FOUNDATION_TRANSIENT_FETCH_RETRY_TIMEOUT_MS = 15_000;",
            self.source,
        )
        self.assertIn(
            "const FOUNDATION_TRANSIENT_FETCH_RETRY_INTERVAL_MS = 500;",
            self.source,
        )
        self.assertIn("const startedAt = Date.now()", poller)
        self.assertIn("while (true)", poller)
        self.assertIn(
            "agent.acceptance.foundationFetchRetryExhausted:${operationName}",
            poller,
        )
        self.assertIn("last transient error", poller)
        policy_start = self.source.index(
            "async function updateFoundationToolPolicy"
        )
        policy_end = self.source.index(
            "async function updateFoundationCapabilityBindingEnabled",
            policy_start,
        )
        policy = self.source[policy_start:policy_end]
        self.assertIn("return retryFoundationTransientFetch(", policy)
        self.assertEqual(policy.count("idempotencyKey"), 2)
        self.assertIn("'capability-policy-upsert'", policy)
        f04_start = self.source.index("async function runFoundationF04Scenario")
        f04_end = self.source.index(
            "async function restoreFoundationExecutorUnavailableBinding",
            f04_start,
        )
        f04 = self.source[f04_start:f04_end]
        self.assertIn(
            "retryFoundationTransientFetch(\n"
            "      resolveFoundationToolTurnSession,",
            f04,
        )
        self.assertIn("`${label}-capability-session-read`", f04)
        self.assertIn("'f04-cleanup-binding-list'", f04)
        self.assertIn("'f04-cleanup-agent-read'", f04)
        self.assertIn("'f04-cleanup-binding-delete'", f04)
        self.assertEqual(f04.count("cleanupIdempotencyKey"), 2)
        self.assertIn("primaryError = error", f04)
        self.assertIn("foundationF04CleanupFailed:", f04)
        self.assertIn("foundationFailureSummary(primaryError)", f04)
        self.assertIn("foundationFailureSummary(cleanupError)", f04)

    def test_attachment_turn_disables_unrelated_thinking(self) -> None:
        attachment_turn = self.source.split(
            "async function runFoundationAttachmentTurn",
            1,
        )[1].split(
            "async function foundationResolvedBytes",
            1,
        )[0]
        self.assertIn("thinkingMode: 'disabled'", attachment_turn)

    def test_harness_registers_agent_namespace(self) -> None:
        self.assertIn("registerAcceptanceHarness('agent'", self.source)

    def test_acceptance_observers_install_before_app_render(self) -> None:
        main_source = DESKTOP_WEB_MAIN.read_text(encoding="utf-8")
        install_call = main_source.index(
            "await installAcceptanceHarnessesForBuild()"
        )
        render_call = main_source.index("createRoot(")

        self.assertLess(install_call, render_call)
        self.assertIn("await installAcceptanceHarnesses()", main_source)
        self.assertNotIn(
            "void import('./acceptance/registry')",
            main_source,
        )

    def test_replay_observer_accepts_primary_and_observation_deliveries(self) -> None:
        self.assertIn(
            "if (payload.event === 'replaying')",
            self.source,
        )
        self.assertIn("foundationF06ReplayingScenarios.add(", self.source)
        self.assertIn("if (!sourceDelivery) return;", self.source)
        self.assertNotIn(
            "observed.deliveryOnly !== true || !sourceDelivery",
            self.source,
        )

    def test_recovery_cursor_is_frozen_at_fault_acknowledgement(self) -> None:
        prepare_start = self.source.index(
            "async function prepareFoundationF06Conversation"
        )
        prepare_end = self.source.index(
            "async function observeFoundationRecoveryFailure",
            prepare_start,
        )
        requested_cursor = self.source.index(
            "const requestedCursor = active.cursor",
            prepare_start,
        )
        handoff_publish = self.source.index(
            "foundationF06PendingHandoffs.set(input.scenarioKey, handoff)",
            requested_cursor,
        )
        fault_request = self.source.index(
            "requestFoundationF06TransportCut(input.faultControlUrl)",
            handoff_publish,
        )
        fault_control_start = self.source.index(
            "async function requestFoundationF06TransportCut",
        )
        fault_control_end = self.source.index(
            "async function finalizeFoundationF06Preparation",
            fault_control_start,
        )
        fault_control = self.source[fault_control_start:fault_control_end]
        self.assertIn("request.open('POST', url, false)", fault_control)
        self.assertNotIn("await fetch(", fault_control)
        transport_disconnect = self.source.index(
            "controller.disconnectTransport()",
            fault_request,
        )
        fault_observation = self.source.index(
            "Foundation AS-F06 fault acknowledgement",
            fault_request,
        )
        cursor_capture = self.source.index(
            "const acknowledgedCursor = activeAtCut.cursor",
            fault_observation,
        )
        sequenced_events = self.source.index(
            "const sequencedEvents = events",
            cursor_capture,
        )
        durable_events = self.source.index(
            "const durableEvents = sequencedEvents.filter",
            sequenced_events,
        )
        duplicate_source = self.source.index(
            "const duplicateSource = [...sequencedEvents]",
            durable_events,
        )
        mutation_probe = self.source.index(
            "publishFault(duplicateSource, activeAtCut.streamGeneration)",
            duplicate_source,
        )
        boundary_publish = self.source.index(
            "resolveBoundary(boundary)",
            mutation_probe,
        )
        boundary_return = self.source.index(
            "return boundary.handoff",
            boundary_publish,
        )
        finalizer = self.source.index(
            "async function finalizeFoundationF06Preparation",
            boundary_return,
        )

        self.assertLess(requested_cursor, handoff_publish)
        self.assertLess(handoff_publish, fault_request)
        self.assertLess(fault_request, transport_disconnect)
        self.assertLess(transport_disconnect, fault_observation)
        self.assertLess(fault_observation, cursor_capture)
        self.assertLess(cursor_capture, sequenced_events)
        self.assertLess(sequenced_events, durable_events)
        self.assertLess(durable_events, duplicate_source)
        self.assertLess(duplicate_source, mutation_probe)
        self.assertIn(
            "!FOUNDATION_F06_PHASE_BY_EVENT[candidate.event]",
            self.source[durable_events:duplicate_source],
        )
        self.assertIn(
            ".find((candidate) =>\n"
            "              Number(candidate.data.seq ?? 0) === acknowledgedCursor)",
            self.source[duplicate_source:mutation_probe],
        )
        self.assertLess(mutation_probe, boundary_publish)
        self.assertNotIn("await ", self.source[cursor_capture:mutation_probe])
        self.assertNotIn(
            "foundationRecoveryCursorAdvancedBeforeFault",
            self.source[prepare_start:prepare_end],
        )
        self.assertIn(
            "foundationRecoveryCursorAdvancedAfterFault",
            self.source[mutation_probe:boundary_publish],
        )
        self.assertIn(
            "]);\n  return boundary.handoff;",
            self.source[boundary_publish:boundary_return + len("return boundary.handoff;")],
        )
        self.assertIn(
            "transitions: []",
            self.source[requested_cursor:boundary_publish],
        )
        self.assertIn(
            "replayRequestCursor: requestedCursor",
            self.source[requested_cursor:boundary_publish],
        )
        self.assertIn(
            "replayDeliveries: []",
            self.source[requested_cursor:boundary_publish],
        )
        self.assertIn(
            "sourceDelivery.sequence > current.replayRequestCursor",
            self.source,
        )
        self.assertEqual(
            self.source[prepare_start:finalizer].count(
                "controller.disconnectTransport()",
            ),
            1,
        )
        self.assertIn(
            "foundationF06PendingHandoffs.delete(scenarioKey)",
            self.source[finalizer:prepare_end],
        )
        self.assertIn(
            "writeFoundationF06Handoff(handoff)",
            self.source[finalizer:prepare_end],
        )
        drain = self.source.index(
            "await foundationF06ReplayRecording",
            finalizer,
        )
        pending_delete = self.source.index(
            "foundationF06PendingHandoffs.delete(scenarioKey)",
            drain,
        )
        self.assertLess(drain, pending_delete)
        self.assertIn(
            "async foundationF06FinalizePreparation",
            self.source,
        )
        self.assertIn(
            "writeFoundationF06CleanupLocator",
            self.source[prepare_start:prepare_end],
        )
        self.assertIn(
            "foundationCleanupLocatorMissing",
            self.source,
        )
        cleanup_start = self.source.index(
            "async function cleanupFoundationF06Scenario",
        )
        cleanup_end = self.source.index(
            "async function runFoundationF06Complete",
            cleanup_start,
        )
        cleanup = self.source[cleanup_start:cleanup_end]
        self.assertIn(
            "removeFoundationF06Handoff(input.scenarioKey);",
            cleanup,
        )
        self.assertNotIn(
            "removeFoundationF06Handoff(input.scenarioKey, false)",
            cleanup,
        )
        self.assertIn("cleanupLocatorCleared", cleanup)
        self.assertIn("localProjectionCleared", cleanup)
        turn_cancel_error = cleanup.index(
            "turnCancellationErrorCode = observedErrorCode(error)",
        )
        queue_cancel = cleanup.index("cleanupStage = 'queue-cancel'")
        self.assertLess(turn_cancel_error, queue_cancel)
        cleanup_identity_check = self.source.index(
            "cleanupLocator.conversationId !== input.conversationId",
            cleanup_start,
        )
        deleted_receipt = self.source.index(
            "cleanupLocator?.state === 'deleted'",
            cleanup_start,
        )
        self.assertLess(cleanup_identity_check, deleted_receipt)

    def test_recovery_preparation_uses_one_fault_bound_attempt(self) -> None:
        prepare_start = self.source.index("async function runFoundationF06Prepare")
        prepare_end = self.source.index(
            "async function prepareFoundationF06Conversation",
            prepare_start,
        )
        observe_start = self.source.index(
            "async function observeFoundationRecoveryFailure",
            prepare_end,
        )
        observe_end = self.source.index(
            "async function exerciseFoundationDurableReload",
            observe_start,
        )

        self.assertNotIn(
            "maximumAttempts",
            self.source[prepare_start:prepare_end],
        )
        self.assertIn("preparationAttempts: 1", self.source[prepare_end:observe_start])
        self.assertIn(
            "faultBoundary?: 'text-prefix' | 'provider-started'",
            self.source[prepare_start:observe_start],
        )
        self.assertIn(
            "candidate.data.stage === 'provider_call_started'",
            self.source[prepare_end:observe_start],
        )
        scenario_runner = FOUNDATION_SCENARIO_RUNNER.read_text(encoding="utf-8")
        self.assertIn(
            '"faultBoundary": "provider-started"',
            scenario_runner,
        )
        self.assertIn(
            "before_outage=prepare_before_outage",
            scenario_runner,
        )
        self.assertIn("await cleanupFoundationF06Scenario", self.source)
        self.assertIn(
            "foundationF06Controllers.set(input.scenarioKey, observed.controller)",
            self.source[prepare_end:observe_start],
        )
        self.assertNotIn(
            "disconnectTransport()",
            self.source[observe_start:observe_end],
        )

    def test_recovery_restores_capabilities_after_transport_recovery(self) -> None:
        prepare_start = self.source.index("async function runFoundationF06Prepare")
        prepare_end = self.source.index(
            "async function prepareFoundationF06Conversation",
            prepare_start,
        )
        prepare = self.source[prepare_start:prepare_end]
        restore_start = self.source.index(
            "async function restoreFoundationF06CapabilityIsolation",
            prepare_end,
        )
        restore_end = self.source.index(
            "async function observeFoundationRecoveryFailure",
            restore_start,
        )
        restore = self.source[restore_start:restore_end]

        self.assertIn("{ restorationMode: 'deferred' },", prepare)
        self.assertIn("readFoundationCapabilityIsolationJournal()", restore)
        self.assertIn(
            "await restorePersistedFoundationCapabilityIsolation()",
            restore,
        )
        self.assertIn("Object.assign(handoff.toolIsolation, restoration)", restore)
        self.assertIn("writeFoundationF06Handoff(handoff)", restore)
        self.assertIn(
            "async foundationF06RestoreCapabilityIsolation",
            self.source,
        )

        runner = FOUNDATION_SCENARIO_RUNNER.read_text(encoding="utf-8")
        coordinator_start = runner.index("class FoundationF06Coordinator")
        coordinator_end = runner.index(
            "class FoundationF12Coordinator",
            coordinator_start,
        )
        coordinator = runner[coordinator_start:coordinator_end]
        active_start = coordinator.index("    def _execute_active(")
        active = coordinator[active_start:]
        transport_restore = active.index("client.restore_station_transport()")
        station_auth = active.index('recovery_boundary="station-restart"')
        capability_restore = active.index(
            "self._restore_capability_isolation(",
            station_auth,
        )
        durable_reload = active.index(
            '"foundationF06DurableReload"',
            capability_restore,
        )
        handoff_export = active.index(
            '"foundationF06ExportRestartHandoff"',
            durable_reload,
        )
        client_restart = active.index("client.restart()", handoff_export)
        client_auth = active.index(
            'recovery_boundary="client-restart"',
            client_restart,
        )
        handoff_import = active.index(
            '"foundationF06ImportRestartHandoff"',
            client_auth,
        )
        direct_probe = active.index('"foundationDirectProbe"', handoff_import)

        self.assertLess(transport_restore, station_auth)
        self.assertLess(station_auth, capability_restore)
        self.assertLess(capability_restore, durable_reload)
        self.assertLess(durable_reload, handoff_export)
        self.assertLess(handoff_export, client_restart)
        self.assertLess(client_restart, client_auth)
        self.assertLess(client_auth, handoff_import)
        self.assertLess(handoff_import, direct_probe)
        self.assertIn(
            'if probe_input.platform == "desktop_app":',
            active[durable_reload:direct_probe],
        )
        self.assertIn(
            "async foundationF06ExportRestartHandoff",
            self.source,
        )
        self.assertIn(
            "async foundationF06ImportRestartHandoff",
            self.source,
        )

    def test_recovery_completion_reads_failure_after_evidence_sync(self) -> None:
        completion_start = self.source.index(
            "async function runFoundationF06Complete",
        )
        completion_end = self.source.index(
            "interface DirectCellAssertionContext",
            completion_start,
        )
        completion = self.source[completion_start:completion_end]
        conversation_readback = completion.index(
            "const stationSnapshot = await foundationConversationReadback(",
        )
        station_assistant = completion.index(
            "const stationAssistant = [...stationSnapshot.messages]",
            conversation_readback,
        )
        message_reconciliation = completion.index(
            "await useChatStore.getState().syncMessages();",
            station_assistant,
        )
        canonical_projection = completion.index(
            "'Foundation AS-F06 canonical terminal projection'",
            message_reconciliation,
        )
        terminal_evidence = completion.index(
            "const terminalEvidence = await foundationTurnEvidence(",
            canonical_projection,
        )
        self.assertLess(conversation_readback, station_assistant)
        self.assertLess(station_assistant, message_reconciliation)
        self.assertLess(message_reconciliation, canonical_projection)
        self.assertLess(canonical_projection, terminal_evidence)
        evidence_sync = completion.index("await foundationF06ReplayRecording")
        latest_handoff = completion.index(
            "const latestHandoff = readFoundationF06Handoff",
            evidence_sync,
        )
        recovery_failure = completion.index(
            "latestHandoff.recoveryFailure",
            latest_handoff,
        )

        self.assertLess(evidence_sync, latest_handoff)
        self.assertLess(latest_handoff, recovery_failure)
        self.assertNotIn(
            "handoff.recoveryFailure",
            completion[:evidence_sync],
        )
        replay_boundary = completion.index(
            "const replayStartTransition = transitions.find",
            latest_handoff,
        )
        station_readback = completion.index(
            "foundationStationReplayReadback({",
            replay_boundary,
        )
        self.assertIn(
            "transition.phase === 'REPLAYING'",
            completion[replay_boundary:station_readback],
        )
        self.assertIn(
            "const replayAfterCursor = latestHandoff.acknowledgedCursor",
            completion[replay_boundary:station_readback],
        )
        self.assertIn(
            "delivery.sequence > replayAfterCursor",
            completion[replay_boundary:station_readback],
        )
        self.assertIn(
            "acknowledgedCursor: replayAfterCursor",
            completion[station_readback:],
        )
        self.assertNotIn(
            "const replayAfterCursor = replayStartTransition.sequence",
            completion[replay_boundary:station_readback],
        )
        self.assertNotIn(
            "const replayAfterCursor = handoff.acknowledgedCursor",
            completion[replay_boundary:station_readback],
        )
        self.assertIn("afterCursor: replayAfterCursor", completion[station_readback:])
        self.assertIn("throughCursor: replayThroughCursor", completion[station_readback:])

    def test_revision_retry_cancels_after_durable_provider_start(self) -> None:
        scenario_start = self.source.index(
            "async function runFoundationF07Scenario",
        )
        scenario_end = self.source.index(
            "interface DirectCellAssertionContext",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("event.event !== 'progress'", scenario)
        self.assertIn(
            "event.data.stage !== 'provider_call_started'",
            scenario,
        )
        self.assertIn(
            "Reply with 20 short numbered items for retry sample",
            scenario,
        )
        self.assertIn(
            "const retrySourceNonce = crypto.randomUUID()",
            scenario,
        )
        self.assertIn(
            "Include nonce ${retrySourceNonce} in every item.",
            scenario,
        )
        self.assertIn("const maxCancellationAttempts = 3", scenario)
        self.assertIn("terminalRaceStatuses.push", scenario)
        self.assertIn(
            "await cleanupFoundationToolConversation(",
            scenario,
        )
        self.assertIn(
            "sourceCancellationStatus !== 'completed'",
            scenario,
        )
        self.assertIn("'retry-source-terminal-race'", scenario)
        self.assertNotIn(
            "100 short items",
            scenario,
        )
        self.assertNotIn("event.event !== 'text'", scenario)
        self.assertEqual(
            scenario.count("await resolveFoundationToolTurnSession()"),
            2,
        )
        self.assertNotIn("input.capabilitySessionId", scenario)
        self.assertIn(
            "sourceParentMessageId: String(sourceUser.parentMessageId ?? '')",
            scenario,
        )
        self.assertIn("stableJson(originalAttemptsBefore)", scenario)
        self.assertIn("stableJson(originalAttemptsAfter)", scenario)
        self.assertNotIn(
            "withoutDiagnosticGenerationTime(originalDiagnosticsBefore)",
            scenario,
        )

    def test_capability_contract_scenario_uses_production_controls(self) -> None:
        scenario_start = self.source.index(
            "async function runFoundationF10Scenario",
        )
        scenario_end = self.source.index(
            "interface DirectCellAssertionContext",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("withFoundationCapabilitiesDisabled(", scenario)
        self.assertIn("withFoundationReadyCapabilityFixture(", scenario)
        self.assertIn("runFoundationF10WithCapabilityIsolation", scenario)
        self.assertIn("const readiness = await api.getAgentCapabilityReadiness(", scenario)
        self.assertIn(
            "{ requireEffectiveCapabilities: true },",
            scenario,
        )
        self.assertIn("toolIsolation", scenario)
        self.assertIn("runAgentCapabilityNegativeControl(", scenario)
        self.assertIn(
            "session.device_id !== stationSession.device_id",
            scenario,
        )
        for control in (
            "'unsupported'",
            "'unauthorized'",
            "'signatureTamper'",
            "'schemaMismatch'",
            "'crossDevice'",
        ):
            self.assertIn(control, scenario)
        self.assertIn("localAttemptDelta", scenario)
        self.assertIn("sideEffectDelta", scenario)
        self.assertIn("crossDeviceSession.session_id", scenario)
        fresh_session_read = scenario.index(
            "await api.listAgentCapabilitySessions()"
        )
        cross_device_selection = scenario.index(
            "const crossDeviceCandidates = stationSessionsBeforeControls.sessions"
        )
        self.assertLess(fresh_session_read, cross_device_selection)
        self.assertIn(".sort((left, right) => {", scenario)
        self.assertIn(
            "Date.parse(timestampIso(right.expires_at))",
            scenario,
        )
        self.assertIn(
            "right.session_id.localeCompare(left.session_id)",
            scenario,
        )
        self.assertNotIn(
            "input.capabilitySessions.station.sessions.find(",
            scenario,
        )

    def test_foundation_readiness_turn_disables_tool_bindings(self) -> None:
        direct_probe = self.source.index("async foundationDirectProbe")
        scenario_start = self.source.index(
            "if (cell === 'AS-F01')",
            direct_probe,
        )
        scenario_end = self.source.index(
            "if (cell === 'AS-F02')",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("withFoundationReadyCapabilityFixture(", scenario)
        self.assertIn("withFoundationCapabilitiesDisabled(", scenario)
        self.assertLess(
            scenario.index("withFoundationReadyCapabilityFixture("),
            scenario.index("withFoundationCapabilitiesDisabled("),
        )
        self.assertIn("thinkingMode: 'disabled'", scenario)
        self.assertIn("scenarioFacts = { toolIsolation }", scenario)
        self.assertIn(
            "{ requireEffectiveCapabilities: true },",
            scenario,
        )
        self.assertNotIn("streamAgentTurn({", scenario)

    def test_queue_scenario_waits_for_receiver_projection(self) -> None:
        direct_probe = self.source.index("async foundationDirectProbe")
        scenario_start = self.source.index(
            "if (cell === 'AS-F02')",
            direct_probe,
        )
        scenario_end = self.source.index(
            "if (cell === 'AS-F03')",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("'Foundation AS-F02 queue projection'", scenario)
        self.assertIn(
            "queueProjection.queuePositions.visibleCount",
            scenario,
        )
        self.assertLess(
            scenario.index("'Foundation AS-F02 queue projection'"),
            scenario.index("return foundationDomSnapshot();"),
        )
        recovery_snapshot = scenario.index(
            "const recoveryVisibleBeforeAction ="
        )
        queue_focus_snapshot = scenario.index(
            "const queueFocusedAfterAction ="
        )
        cancellation = scenario.index(
            "await cancelFoundationQueuedTurns(conversation.conversation_id)"
        )
        self.assertLess(recovery_snapshot, cancellation)
        self.assertLess(queue_focus_snapshot, cancellation)
        self.assertIn("visible: recoveryVisibleBeforeAction", scenario)
        self.assertIn("queueFocused: queueFocusedAfterAction", scenario)
        self.assertNotIn(
            "visible: queueFullRecovery.getClientRects().length > 0",
            scenario,
        )

    def test_queue_development_slice_stops_after_recovery_and_cleans_up(self) -> None:
        direct_probe = self.source.index("async foundationDirectProbe")
        scenario_start = self.source.index(
            "if (cell === 'AS-F02')",
            direct_probe,
        )
        scenario_end = self.source.index(
            "if (cell === 'AS-F03')",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("if (developmentSlice === 'queue-full')", scenario)
        self.assertIn("typedQueueFull:", scenario)
        self.assertIn("editQueueFocused: queueFocused", scenario)
        self.assertIn("queueStateUnchanged:", scenario)
        self.assertIn("zeroAutomaticResend:", scenario)
        self.assertIn("cleanupComplete,", scenario)
        self.assertIn(
            "await cancelFoundationQueuedTurns(conversation.conversation_id)",
            scenario,
        )
        self.assertIn(
            "await deleteFoundationConversation(\n"
            "            conversation.conversation_id,\n"
            "          )",
            scenario,
        )

    def test_runtime_unavailable_development_journey_uses_production_paths(self) -> None:
        start = self.source.index("async runDevelopmentRuntimeUnavailable")
        end = self.source.index("async sendMessage", start)
        scenario = self.source[start:end]

        self.assertIn("await api.updateProvider(providerId", scenario)
        self.assertIn("useChatStore.getState().sendMessage(", scenario)
        self.assertIn("message.typedError?.error_type === 'RUNTIME_UNAVAILABLE'", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="select-runtime"]',
            scenario,
        )
        self.assertIn("getAgentSurface(agent.name) === 'profile'", scenario)
        self.assertIn("tracesAfter.entries.length === tracesBefore.entries.length", scenario)
        self.assertIn("readbackAfter.messages.length === readbackBefore.messages.length", scenario)
        self.assertIn("await deleteFoundationConversation(conversationId)", scenario)

    def test_model_unavailable_development_journey_uses_real_provider(self) -> None:
        start = self.source.index("async runDevelopmentProviderModelUnavailable")
        end = self.source.index("async runDevelopmentProviderRateLimit", start)
        scenario = self.source[start:end]

        self.assertIn("await api.addModel(sourceAgent.provider", scenario)
        self.assertIn("const originalModelConfig =", scenario)
        self.assertIn(
            "foundation-model-unavailable-${sampleId}-${crypto.randomUUID()}",
            scenario,
        )
        self.assertIn("await useAgentStore.getState().createAgent({", scenario)
        self.assertIn(
            "streaming: originalModelConfig.streaming",
            scenario,
        )
        self.assertIn(
            "function_call: originalModelConfig.function_call",
            scenario,
        )
        self.assertIn(
            "vision: originalModelConfig.vision",
            scenario,
        )
        self.assertIn(
            "reasoning: originalModelConfig.reasoning",
            scenario,
        )
        self.assertIn("await api.setSelectedAgent(agent.name)", scenario)
        self.assertIn(
            "useAgentStore.getState().setSelectedAgent(agent.name)",
            scenario,
        )
        self.assertIn("await waitForCapabilitySessionEvidence()", scenario)
        self.assertIn("useChatStore.getState().sendMessage(", scenario)
        readback_index = scenario.index(
            "const [readbackBefore, tracesBefore, queueBefore]"
        )
        selection_index = scenario.index(
            "await useChatStore.getState().selectSession(conversationId)",
            readback_index,
        )
        message_baseline_index = scenario.index(
            "const messageCountBefore",
            selection_index,
        )
        self.assertLess(readback_index, selection_index)
        self.assertLess(selection_index, message_baseline_index)
        self.assertIn("=== 'PROVIDER_MODEL_UNAVAILABLE'", scenario)
        self.assertIn("EVENT.AGENT_TURN_STREAM_EVENT", scenario)
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn(
            "normalizeProjectedStationPayload(sourceDelivery.rawPayload.data)",
            scenario,
        )
        self.assertIn(
            '[data-pt-agent-message-error-recovery="choose-compatible-model"]',
            scenario,
        )
        self.assertIn(
            "evidenceField(\n            latestTraceRecord,\n"
            "            'providerCalls',\n            'provider_calls',",
            scenario,
        )
        self.assertIn("providerCallCount: latestProviderCalls.length", scenario)
        self.assertIn("completedAssistantCount:", scenario)
        self.assertIn("buildDirectRuntimeAttestation(", scenario)
        self.assertIn("evaluateBaseProviderModelUnavailableFacts(", scenario)
        self.assertIn("scenarioFacts.cleanup = cleanup", scenario)
        for role in (
            "'receiver-dom':",
            "'station-readback':",
            "'runtime-events':",
            "'measurement-report':",
            "'side-effect-count':",
            "replay: scenarioFacts.replay",
        ):
            self.assertIn(role, scenario)
        self.assertIn(
            "const deletionErrorCode = await deleteFoundationConversation(",
            scenario,
        )
        self.assertIn(
            "await api.deleteAgent(disposableAgentId)",
            scenario,
        )
        self.assertIn(
            "await api.deleteModel(sourceAgent.provider, missingModel)",
            scenario,
        )
        self.assertIn("disposableAgentDeleted,", scenario)
        self.assertIn("modelAdded,", scenario)
        self.assertIn("modelRemoved,", scenario)
        self.assertIn(
            "resourceKind: 'provider-model-unavailable-fixture'",
            scenario,
        )
        self.assertIn(
            "resourceIdHash: await sha256Hex(stableJson({",
            scenario,
        )

    def test_provider_rate_limit_journey_uses_real_provider_path(self) -> None:
        start = self.source.index("async runDevelopmentProviderRateLimit")
        end = self.source.index("async runDevelopmentProviderTimeout", start)
        scenario = self.source[start:end]

        self.assertIn("new URL(providerBaseUrl)", scenario)
        self.assertIn(
            "createGovernedToolRuntimeFixture(\n"
            "          'provider-rate-limit',",
            scenario,
        )
        self.assertIn(
            "foundation-provider-rate-limit-${sampleId}-",
            scenario,
        )
        self.assertIn("thinkingMode: 'auto'", scenario)
        self.assertIn("chatConfig: JSON.stringify({ tools: [] })", scenario)
        self.assertIn("useChatStore.getState().sendMessage(", scenario)
        self.assertIn("=== 'PROVIDER_RATE_LIMIT'", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="retry-later"]',
            scenario,
        )
        self.assertIn(
            "classifiedReason === FailoverReason.RATE_LIMIT",
            scenario,
        )
        self.assertIn(
            "classifiedReason === 'FAILOVER_REASON_RATE_LIMIT'",
            scenario,
        )
        self.assertIn("providerCallCount: latestProviderCalls.length", scenario)
        self.assertIn("classifiedErrorCount: classifiedErrors.length", scenario)
        self.assertIn("completedAssistantCount:", scenario)
        self.assertIn("queueStateBeforeHash", scenario)
        self.assertIn("queueStateAfterHash", scenario)
        self.assertIn("conversationVersionBefore:", scenario)
        self.assertIn("conversationVersionAfter:", scenario)
        self.assertIn("buildDirectRuntimeAttestation(", scenario)
        self.assertIn("evaluateBaseProviderRateLimitFacts(", scenario)
        self.assertIn("scenarioFacts.cleanup = cleanup", scenario)
        for role in (
            "'receiver-dom':",
            "'station-readback':",
            "'runtime-events':",
            "'measurement-report':",
            "'side-effect-count':",
            "replay,",
        ):
            self.assertIn(role, scenario)
        self.assertIn(
            "resourceKind: 'provider-rate-limit-fixture'",
            scenario,
        )
        self.assertIn(
            "clearFoundationLocalConversationProjection(conversationId)",
            scenario,
        )
        self.assertIn(
            "await deleteFoundationConversation(",
            scenario,
        )
        self.assertIn("await api.deleteAgent(disposableAgentId)", scenario)
        self.assertIn("await api.deleteModel(", scenario)
        self.assertIn("await api.deleteProvider(", scenario)
        self.assertNotIn("recovery.click()", scenario)
        self.assertIn(
            "agent.acceptance.governedToolRuntimeFixtureCleanupFailed",
            self.source,
        )
        self.assertNotIn(
            "await api.deleteProvider(providerId).catch(() => undefined)",
            self.source,
        )

    def test_provider_timeout_development_journey_uses_real_provider(self) -> None:
        start = self.source.index("async runDevelopmentProviderTimeout")
        end = self.source.index("async runDevelopmentLoopBudget", start)
        scenario = self.source[start:end]

        self.assertIn("const sourceAgent = selectedAgent()", scenario)
        self.assertIn(
            "foundation-provider-timeout-${sampleId}-${crypto.randomUUID()}",
            scenario,
        )
        self.assertIn("thinkingMode: 'disabled'", scenario)
        self.assertIn("chatConfig: JSON.stringify({ tools: [] })", scenario)
        self.assertIn(
            "agent.acceptance.providerTimeoutToolIsolationFailed",
            scenario,
        )
        self.assertIn("capability.capability_id.startsWith('tool:')", scenario)
        self.assertIn("useChatStore.getState().sendMessage(", scenario)
        self.assertIn("max_output_tokens: 8192", scenario)
        self.assertIn("wall_time_ms: requestedWallTimeMs", scenario)
        self.assertIn("requestedWallTimeMs = 180_000", scenario)
        self.assertIn("=== 'PROVIDER_TIMEOUT'", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="retry"]',
            scenario,
        )
        self.assertIn(
            "evidenceField(\n            latestTraceRecord,\n"
            "            'providerCalls',\n            'provider_calls',",
            scenario,
        )
        self.assertIn("latestProviderCalls.length === 1", scenario)
        self.assertIn("classifiedErrors.length === 1", scenario)
        self.assertIn(
            "classifiedReason === FailoverReason.TIMEOUT",
            scenario,
        )
        self.assertIn(
            "classifiedReason === 'FAILOVER_REASON_TIMEOUT'",
            scenario,
        )
        self.assertIn("zeroSuccessfulCompletion:", scenario)
        self.assertIn("await waitForCapabilitySessionEvidence()", scenario)
        self.assertIn("EVENT.AGENT_TURN_STREAM_EVENT", scenario)
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn(
            "normalizeProjectedStationPayload(sourceDelivery.rawPayload.data)",
            scenario,
        )
        self.assertIn("buildDirectRuntimeAttestation(", scenario)
        self.assertIn("runtimeAttestation,", scenario)
        for role in (
            "'receiver-dom':",
            "'station-readback':",
            "'runtime-events':",
            "'measurement-report':",
            "'side-effect-count':",
            "replay,",
        ):
            self.assertIn(role, scenario)
        self.assertIn(
            "resourceKind: 'provider-timeout-fixture'",
            scenario,
        )
        self.assertIn(
            "clearFoundationLocalConversationProjection(conversationId)",
            scenario,
        )
        self.assertIn(
            "await cleanupFoundationToolConversation(\n"
            "              conversationId,\n"
            "              turnId,\n"
            "              30_000,\n",
            scenario,
        )
        self.assertNotIn("await deleteFoundationConversation(", scenario)
        self.assertIn("await api.deleteAgent(disposableAgentId)", scenario)
        self.assertIn("disposableAgentDeleted,", scenario)
        self.assertIn("agentRestored,", scenario)
        self.assertNotIn("recovery.click()", scenario)

    def test_tool_conversation_cleanup_settles_all_turn_dependencies(self) -> None:
        start = self.source.index("async function cleanupFoundationToolConversation")
        end = self.source.index(
            "function clearFoundationLocalConversationProjection",
            start,
        )
        cleanup = self.source[start:end]

        cancel_turn = cleanup.index("await api.cancelAgentTurn(turnId)")
        cancel_queue = cleanup.index(
            "await cancelFoundationQueuedTurns(conversationId)"
        )
        delete_conversation = cleanup.index(
            "await deleteFoundationConversation("
        )
        self.assertLess(cancel_turn, cancel_queue)
        self.assertLess(cancel_queue, delete_conversation)
        self.assertIn("queueCancellationError", cleanup)
        self.assertIn("cleanupCode", cleanup)

    def test_loop_budget_development_journey_reuses_f04_tool_loop(self) -> None:
        start = self.source.index("async runDevelopmentLoopBudget")
        end = self.source.index("async runDevelopmentUnknownTool", start)
        scenario = self.source[start:end]

        self.assertIn("runFoundationToolLoopBudget({", scenario)
        self.assertIn("platform = 'desktop_app'", scenario)
        self.assertIn("foundationToolFixture(agentId, platform)", scenario)
        self.assertIn("selectConversation: true", scenario)
        selection = scenario.index(
            "await useChatStore.getState().selectSession(conversationId);",
        )
        recovery_wait = scenario.index(
            "'loop-budget Inspect budget recovery'",
        )
        self.assertLess(selection, recovery_wait)
        self.assertIn("=== 'TOOL_LOOP_BUDGET_EXHAUSTED'", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="inspect-budget"]',
            scenario,
        )
        self.assertIn("view?.type === 'turnDetails'", scenario)
        self.assertIn("executionAfterLimit === 0", scenario)
        self.assertIn(
            "providerCallsAfterAction === providerCallsBeforeAction",
            scenario,
        )
        self.assertIn("scenarioFacts,", scenario)
        self.assertIn("runtimeAttestation,", scenario)
        self.assertIn("'station-readback':", scenario)
        self.assertIn("'runtime-events':", scenario)
        self.assertIn("'measurement-report':", scenario)
        self.assertIn("'side-effect-count':", scenario)
        self.assertIn("replay: scenarioFacts.replay", scenario)
        self.assertIn("resourceKind: 'loop-budget-fixture'", scenario)
        self.assertIn(
            "await cleanupFoundationToolConversation(conversationId, turnId)",
            scenario,
        )

    def test_unknown_tool_development_journey_uses_real_provider(self) -> None:
        start = self.source.index("async runDevelopmentUnknownTool")
        end = self.source.index("async sendMessage", start)
        scenario = self.source[start:end]

        self.assertIn("foundationToolFixture(agentId, 'secondary'", scenario)
        self.assertIn("toolName: unknownToolId", scenario)
        self.assertIn(
            "prepareFoundationSelectiveCapabilityIsolation(",
            scenario,
        )
        self.assertIn("EVENT.AGENT_TURN_STREAM_EVENT", scenario)
        self.assertIn("payload.data.stage !== 'provider_call_started'", scenario)
        self.assertIn(
            "updateFoundationCapabilityBindingEnabled(",
            scenario,
        )
        self.assertIn("useChatStore.getState().sendMessage(", scenario)
        self.assertIn("const unknownToolId = 'skills_list'", scenario)
        self.assertIn("=== 'TOOL_UNKNOWN'", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="choose-tool"]',
            scenario,
        )
        self.assertIn(
            "foundationIncompatibleExecutionSnapshot(",
            scenario,
        )
        self.assertIn("providerCalls.length === 1", scenario)
        self.assertIn("zeroDecisionOrExecution:", scenario)
        self.assertIn("chooseToolHasNoAutomaticRetry:", scenario)
        self.assertIn("recovery.click()", scenario)
        self.assertIn(
            "await deleteFoundationConversation(",
            scenario,
        )
        self.assertIn(
            "cleanupFoundationToolConversation(",
            scenario,
        )
        self.assertIn(
            "restorePersistedFoundationCapabilityIsolation()",
            scenario,
        )
        self.assertNotIn("foundation_unknown_tool", scenario)
        self.assertNotIn("unregistered", scenario)
        self.assertNotIn("addModel(", scenario)

    def test_two_topic_restart_scenario_uses_production_authorities(self) -> None:
        snapshot_start = self.source.index(
            "async function foundationF12TopicSnapshot",
        )
        snapshot_end = self.source.index(
            "async function foundationF12ReceiverSnapshot",
            snapshot_start,
        )
        snapshot = self.source[snapshot_start:snapshot_end]
        prepare_start = self.source.index(
            "async function runFoundationF12Prepare",
        )
        regenerate_start = self.source.index(
            "async function regenerateFoundationTurnWithDiagnostics",
        )
        regenerate_end = self.source.index(
            "async function runFoundationF12Prepare",
            regenerate_start,
        )
        regenerate = self.source[regenerate_start:regenerate_end]
        complete_start = self.source.index(
            "async function runFoundationF12Complete",
            prepare_start,
        )
        prepare = self.source[prepare_start:complete_start]
        fixture_helper_start = self.source.index(
            "async function runFoundationF12PrepareWithCapabilityFixture",
            prepare_start,
        )
        fixture_helper_end = self.source.index(
            "async function traverseFoundationF12Branches",
            fixture_helper_start,
        )
        fixture_helper = self.source[fixture_helper_start:fixture_helper_end]
        complete_end = self.source.index(
            "async function foundationRevisionMessageFact",
            complete_start,
        )
        complete = self.source[complete_start:complete_end]

        self.assertIn("withFoundationCapabilitiesDisabled(", prepare)
        self.assertIn("withFoundationReadyCapabilityFixture(", fixture_helper)
        self.assertIn("runFoundationF12Prepare({", fixture_helper)
        self.assertIn(
            "runFoundationF12PrepareWithCapabilityFixture({",
            self.source,
        )
        self.assertIn("JSON.parse(stableJson(snapshot))", snapshot)
        self.assertIn("topicLabel: topic.key", snapshot)
        self.assertNotIn("key: topic.key", snapshot)
        self.assertIn("runFoundationF12Turn({", prepare)
        self.assertEqual(prepare.count("runFoundationF12Turn({"), 4)
        self.assertIn("await api.regenerateAgentTurn({", regenerate)
        self.assertIn("foundationF12MessageListErrorDebug(error)", regenerate)
        self.assertIn("await api.getAgentConversation(input.conversationId)", regenerate)
        self.assertIn("`expected=${input.expectedVersion}`", regenerate)
        self.assertIn("`actual=${actual.version}`", regenerate)
        self.assertEqual(
            prepare.count("await regenerateFoundationTurnWithDiagnostics({"),
            2,
        )
        self.assertNotIn("await api.regenerateAgentTurn({", prepare)
        self.assertIn("await api.selectAgentActiveBranch({", prepare)
        self.assertIn("staleExpectedVersion", prepare)
        self.assertIn("foundationF12TopicSnapshot(", prepare)
        self.assertIn("foundationF12ReceiverSnapshot(", prepare)
        self.assertIn("writeFoundationF12Handoff(handoff)", prepare)
        self.assertIn("label: 'BetaOriginal'", prepare)
        self.assertIn(
            "selectedBranchMessageId: betaAssistant.messageId",
            prepare,
        )
        self.assertNotIn("label: 'BetaSibling'", prepare)
        self.assertIn("readFoundationF12Handoff(input.scenarioKey)", complete)
        self.assertIn("alphaPostRestartHash", complete)
        self.assertIn("betaPostRestartHash", complete)
        self.assertIn("traverseFoundationF12Branches(", complete)
        self.assertIn("alternatePostRestart", self.source)
        self.assertIn("restoredSelectedPostRestart", self.source)
        self.assertIn("stationRestarted:", complete)
        self.assertIn("clientRestarted:", complete)
        self.assertNotIn("noCrossTopicReferences: true", self.source)

        direct_probe = self.source.index("async foundationDirectProbe")
        f12 = self.source.index("if (cell === 'AS-F12')", direct_probe)
        next_cell = self.source.index("if (cell === 'AS-F05')", f12)
        f12_dispatch = self.source[f12:next_cell]
        self.assertIn("runFoundationF12Complete(stationRestart", f12_dispatch)
        self.assertNotIn("createAgentConversation", f12_dispatch)

    def test_two_topic_cleanup_deletes_both_topics_and_handoff(self) -> None:
        cleanup_start = self.source.index(
            "async function cleanupFoundationF12Scenario",
        )
        cleanup_end = self.source.index(
            "async function runFoundationF12Prepare",
            cleanup_start,
        )
        cleanup = self.source[cleanup_start:cleanup_end]

        self.assertIn("for (const conversationId of", cleanup)
        self.assertIn("await deleteFoundationConversation(conversationId)", cleanup)
        self.assertIn("removeFoundationF12Handoff(input.scenarioKey)", cleanup)
        self.assertIn("deletedConversationIds.length === conversationIds.length", cleanup)

    def test_agent_topic_reconciliation_refreshes_authoritative_branch_projection(
        self,
    ) -> None:
        cache_source = SHARED_AGENT_CHAT_CACHE.read_text(encoding="utf-8")
        chat_source = DESKTOP_CHAT_STORE.read_text(encoding="utf-8")
        runtime_source = DESKTOP_AGENT_TOPIC_RUNTIME.read_text(encoding="utf-8")
        tool_runtime_source = DESKTOP_TOOL_RUNTIME.read_text(encoding="utf-8")
        sync_start = chat_source.index("syncMessages: async () =>")
        sync_end = chat_source.index("applyRecoveredTurnEvent:", sync_start)
        sync_messages = chat_source[sync_start:sync_end]

        self.assertIn("refreshConversation(conversationId", cache_source)
        self.assertIn("replaceMessages(conversationId, messages)", cache_source)
        self.assertIn(
            "agentChatCache.refreshConversation(currentSessionKey)",
            sync_messages,
        )
        self.assertNotIn(
            "agentChatCache.syncConversation(currentSessionKey)",
            sync_messages,
        )
        self.assertIn(
            "toolRuntime.reconcileMessages(folded)",
            chat_source,
        )
        self.assertIn(
            "reconcileToolProjectionState(this.state, reconciled)",
            tool_runtime_source,
        )
        self.assertIn(
            "api.exportAgentTurnDiagnostics(turnId)",
            tool_runtime_source,
        )
        self.assertEqual(
            runtime_source.count(
                "await useChatStore.getState().syncMessages();",
            ),
            2,
        )

    def test_denial_evidence_distinguishes_policy_and_user_denial(self) -> None:
        helper_start = self.source.index("function diagnosticToolCase")
        helper_end = self.source.index(
            "async function foundationToolSideEffectCount",
            helper_start,
        )
        helper = self.source[helper_start:helper_end]

        deny_policy_branch = helper.index("else if (policy === 'deny')")
        manual_wait_state = helper.index("states.push('awaiting_user')")
        self.assertLess(deny_policy_branch, manual_wait_state)
        self.assertIn("states.push('denied')", helper)
        self.assertIn("states.push('awaiting_user')", helper)
        self.assertIn(
            "states.push(approved ? 'approved' : 'denied')",
            helper,
        )
        self.assertNotIn("if (status === 'denied')", helper)

    def test_revision_scenario_disables_capabilities_and_restores_them(self) -> None:
        revision_start = self.source.index(
            "async function runFoundationF07Scenario",
        )
        revision_end = self.source.index(
            "function foundationF10RejectionFact",
            revision_start,
        )
        revision = self.source[revision_start:revision_end]
        self.assertIn("sourceCancellationStatus", revision)
        self.assertIn("sourceStreamCancellationObserved", revision)
        self.assertNotIn(
            "if (!retrySourceResult.events.some",
            revision,
        )
        self.assertEqual(revision.count(".branchFromMessage("), 1)
        self.assertNotIn("label: 'F07Selected'", revision)
        self.assertIn(
            "await api.getAgentConversation(conversation.conversation_id)",
            revision,
        )
        self.assertIn("currentSessionMatchesScenario:", revision)
        self.assertIn("targetInStore:", revision)
        self.assertIn("targetInOriginalReadback:", revision)
        branch_action = revision[
            revision.index("const branchStoreBefore")
            : revision.index("const selectedBranchConversation")
        ]
        self.assertLess(
            branch_action.index("await branchStoreBefore.selectSession("),
            branch_action.index("await useChatStore.getState().branchFromMessage("),
        )
        self.assertLess(
            branch_action.index("await branchStoreBefore.loadSessions();"),
            branch_action.index("await useChatStore.getState().branchFromMessage("),
        )

        helper_start = self.source.index(
            "async function runFoundationF07WithCapabilityIsolation",
        )
        helper_end = self.source.index(
            "function evaluateF01",
            helper_start,
        )
        helper = self.source[helper_start:helper_end]
        self.assertIn("withFoundationReadyCapabilityFixture(", helper)
        self.assertIn("await resolveFoundationToolTurnSession()", helper)
        self.assertIn("withFoundationCapabilitiesDisabled(", helper)
        self.assertIn(
            "{ requireEffectiveCapabilities: true },",
            helper,
        )

        fixture_start = self.source.index(
            "async function prepareFoundationReadyCapabilityFixture",
        )
        fixture_end = self.source.index(
            "async function startFoundationToolTurn",
            fixture_start,
        )
        fixture = self.source[fixture_start:fixture_end]
        self.assertIn("foundationToolFixture(agentId, platform)", fixture)
        self.assertIn("CapabilityApprovalPolicy.MANUAL", fixture)
        self.assertIn(
            "setupIdempotencyKey: crypto.randomUUID()",
            fixture,
        )
        self.assertIn("parseFoundationCapabilityFixtureJournal(", fixture)
        self.assertIn("await prepareFoundationCapabilityFixture(journal)", fixture)
        self.assertIn(
            "await restorePersistedFoundationCapabilityIsolation()",
            fixture,
        )
        self.assertIn(
            "await restorePersistedFoundationCapabilityFixture()",
            fixture,
        )
        self.assertIn("cleanupExpectedRevision", self.source)
        self.assertIn("cleanupIdempotencyKey", self.source)
        self.assertIn(
            "BigInt(cleanupExpectedRevision), cleanupIdempotencyKey",
            self.source,
        )

        direct_probe = self.source.index("async foundationDirectProbe")
        scenario_start = self.source.index(
            "if (cell === 'AS-F07')",
            direct_probe,
        )
        scenario_end = self.source.index(
            "capabilitySessions = await waitForCapabilitySessionEvidence()",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("runFoundationF07WithCapabilityIsolation({", scenario)
        self.assertIn(
            "restorePersistedFoundationCapabilityIsolation",
            self.source,
        )
        self.assertIn(
            "FOUNDATION_CAPABILITY_ISOLATION_STORAGE_KEY",
            self.source,
        )
        self.assertIn("restorationVerified", self.source)
        isolation_start = self.source.index(
            "async function withFoundationCapabilitiesDisabled",
        )
        isolation_end = self.source.index(
            "async function startFoundationToolTurn",
            isolation_start,
        )
        isolation = self.source[isolation_start:isolation_end]
        self.assertLess(
            isolation.index(
                "await restorePersistedFoundationCapabilityIsolation()",
            ),
            isolation.index("window.localStorage.setItem("),
        )
        self.assertLess(
            isolation.index("const authoritativeAgent = await api.getAgent(agentId)"),
            isolation.index("window.localStorage.setItem("),
        )
        self.assertLess(
            isolation.index(
                "assertFoundationCapabilityIsolationPrerequisites(",
            ),
            isolation.index("window.localStorage.setItem("),
        )
        self.assertLess(
            isolation.index(
                "parseFoundationCapabilityIsolationJournal(serializedJournal)",
            ),
            isolation.index("window.localStorage.setItem("),
        )
        self.assertIn(
            "updateFoundationCapabilityBindingEnabled(\n"
            "        authoritativeAgent,",
            isolation,
        )

        runner = FOUNDATION_SCENARIO_RUNNER.read_text(encoding="utf-8")
        self.assertIn(
            '"restoreFoundationCapabilityIsolation"',
            runner,
        )
        self.assertIn(
            "remove_storage=not restoration_errors",
            runner,
        )
        self.assertIn(
            "CLEANUP_FAILED: {cleanup_kind} failed",
            runner,
        )
        self.assertIn(
            'required = result.get("restorationRequired")',
            runner,
        )
        self.assertIn(
            "if not isinstance(required, bool):",
            runner,
        )
        self.assertIn(
            "planFoundationCapabilityBindingRestoration(",
            self.source,
        )
        restore_start = self.source.index(
            "async function restorePersistedFoundationCapabilityIsolation",
        )
        restore_end = self.source.index(
            "function readFoundationCapabilityFixtureJournal",
            restore_start,
        )
        restore = self.source[restore_start:restore_end]
        self.assertLess(
            restore.index("await restoreFoundationCapabilityBindings("),
            restore.index("await api.upsertAgentCapabilityBinding("),
        )
        self.assertIn(
            "const currentBindings = "
            "await api.listAgentCapabilityBindings(journal.agentId)",
            restore,
        )
        self.assertIn(
            "planFoundationCapabilityBindingRestoration(",
            restore,
        )
        self.assertIn("await api.listAgents()", restore)
        self.assertEqual(restore.count("await api.getAgent(journal.agentId)"), 1)
        self.assertLess(
            restore.rindex("await api.getAgent(journal.agentId)"),
            restore.rindex(
                "window.localStorage.removeItem("
                "FOUNDATION_CAPABILITY_ISOLATION_STORAGE_KEY"
            ),
        )
        self.assertIn(
            "isFoundationCapabilityIsolationRestored(toolIsolation)",
            self.source,
        )
        self.assertNotIn(
            "Number(toolIsolation.disabledBindingCount)",
            self.source,
        )

    def test_harness_exposes_login(self) -> None:
        self.assertIn("loginWithPassword", self.source)
        login_start = self.source.index("async loginWithPassword")
        login_end = self.source.index("async logout()", login_start)
        login = self.source[login_start:login_end]

        self.assertLess(
            login.index("identityRuntime.boot()"),
            login.index("'identity login precondition'"),
        )
        self.assertIn(
            "if (useSessionStore.getState().authenticated)",
            login,
        )
        self.assertIn("await identityRuntime.logout()", login)
        self.assertLess(
            login.index("'identity login precondition'"),
            login.index("'identity account gate before login'"),
        )

    def test_cleanup_logout_closes_identity_phase_before_session_reset(
        self,
    ) -> None:
        identity_runtime = IDENTITY_RUNTIME.read_text(encoding="utf-8")
        logout_start = identity_runtime.index("logout = async ()")
        logout_end = identity_runtime.index(
            "revalidateIfNeeded =",
            logout_start,
        )
        logout = identity_runtime[logout_start:logout_end]

        self.assertLess(
            logout.index("this.dispatch({ type: 'LOGOUT_REQUESTED' })"),
            logout.index("await useSessionStore.getState().logout()"),
        )
        self.assertLess(
            logout.index("await useSessionStore.getState().logout()"),
            logout.index("await this.loadAuthGate('logout', false)"),
        )
        self.assertIn("await identityRuntime.logout()", self.source)
        self.assertNotIn(
            "await useSessionStore.getState().logout()",
            self.source,
        )

    def test_harness_exposes_navigate_to_agent(self) -> None:
        start = self.source.index("async navigateToAgent()")
        end = self.source.index(
            "async reconcileChatSuiteModelProjection()",
            start,
        )
        navigate = self.source[start:end]

        self.assertLess(
            navigate.index("identityRuntime.boot()"),
            navigate.index("'authenticated Agent runtime owner'"),
        )
        self.assertLess(
            navigate.index("'authenticated Agent runtime owner'"),
            navigate.index("const actorId ="),
        )
        self.assertNotIn("installRuntime(", navigate)
        self.assertNotIn("bootstrapRuntime(", navigate)
        descriptor = AGENT_PAGE_DESCRIPTOR.read_text(encoding="utf-8")
        self.assertIn(
            "runtimes: ['agent-capability', 'agent-topic', 'agent-chat', "
            "'agent-tool', 'social']",
            descriptor,
        )
        self.assertIn("session.authenticated", navigate)
        self.assertIn("identity.lifecycle.state === 'ready'", navigate)
        self.assertIn("api.accountListRestorable()", navigate)
        self.assertIn("api.acceptanceSessionPersistenceState()", navigate)
        self.assertIn("api.authRestoreSession()", navigate)
        self.assertEqual(
            navigate.count("await boundedAcceptanceProbe("),
            3,
        )
        self.assertIn(
            "'restorable account diagnostic'",
            navigate,
        )
        self.assertIn(
            "'session persistence diagnostic'",
            navigate,
        )
        self.assertIn(
            "'session restore diagnostic'",
            navigate,
        )
        self.assertIn(
            "agent.acceptance.authenticatedAgentOwnerUnavailable:",
            navigate,
        )
        self.assertIn("restoreFailure,", navigate)
        self.assertIn("restorableSessionCount:", navigate)
        self.assertIn("agent.acceptance.authenticatedAgentOwnerRequired", navigate)
        self.assertIn("EVENT.NAVIGATION_REQUESTED", navigate)
        self.assertIn("resource: 'sessions'", navigate)
        self.assertIn("getClientRects()", navigate)
        self.assertIn("actorId,", navigate)
        self.assertIn(
            "identityState: identityRuntime.getSnapshot().lifecycle.state",
            navigate,
        )

    def test_profile_restart_requires_restored_actor_continuity(self) -> None:
        profile = (RUNNER.parent / "chat_profile_scenarios.py").read_text(
            encoding="utf-8",
        )
        start = profile.index("def restart_documents(")
        restart = profile[start:]

        self.assertIn(
            'navigation = runner.harness("navigateToAgent", timeout=120)',
            restart,
        )
        self.assertIn(
            'navigation.get("actorId") == runner.actor_ptid',
            restart,
        )
        self.assertIn(
            'navigation.get("identityState") == "ready"',
            restart,
        )
        self.assertIn('"identityReadback": navigation', restart)
        self.assertIn(
            'persistence_before = runner.harness("getSessionPersistenceState")',
            restart,
        )
        self.assertIn(
            'persistence_before.get("rawSessionPresent") is True',
            restart,
        )

    def test_session_persistence_probe_is_acceptance_only_and_redacted(self) -> None:
        commands = DESKTOP_AUTH_COMMANDS.read_text(encoding="utf-8")
        main = DESKTOP_MAIN.read_text(encoding="utf-8")
        start = commands.index("pub fn acceptance_session_persistence_state()")
        end = commands.index("pub fn auth_restore_session(", start)
        probe = commands[start:end]

        self.assertIn('#[cfg(feature = "acceptance-webdriver")]', commands[:start])
        self.assertIn("auth::acceptance_session_persistence_state", main)
        self.assertIn('"rawSessionPresent"', probe)
        self.assertIn('"rawSessionActorMatches"', probe)
        self.assertNotIn('"actor_ptid"', probe)
        self.assertNotIn('"token"', probe)

    def test_session_restore_resumes_station_before_network_recovery(self) -> None:
        source = DESKTOP_AUTH_SERVICE.read_text(encoding="utf-8")
        start = source.index("pub(crate) fn auth_restore_session_for_device(")
        end = source.index("pub fn auth_validate_token(", start)
        restore = source[start:end]

        local_session = restore.index(
            "session_vault::load_raw_session_for_account",
        )
        station_scope = restore.index(
            "access_scope::<AuthSessionPayload>(&state.station)",
        )
        oauth_recovery = restore.index(
            "reconcile_broker_cancellations_after_restart",
        )
        takeover = restore.index(
            "takeover_station_session_token_for_restore",
        )
        self.assertLess(local_session, station_scope)
        self.assertLess(station_scope, oauth_recovery)
        self.assertLess(oauth_recovery, takeover)

    def test_harness_exposes_send_message(self) -> None:
        self.assertIn("sendMessage", self.source)
        self.assertIn("useChatStore", self.source)

    def test_harness_exposes_get_messages(self) -> None:
        self.assertIn("getMessages", self.source)

    def test_harness_exposes_wait_for_response(self) -> None:
        self.assertIn("waitForAssistantResponse", self.source)

    def test_provider_fixture_requires_station_model_and_topic_ownership(self) -> None:
        ensure_provider = self.source.index("async ensureProvider")
        model_readback = self.source.index(
            "let availableModels = await api.listAvailableModels()",
            ensure_provider,
        )
        model_persistence = self.source.index(
            "await api.addModel(providerId",
            model_readback,
        )
        model_verification = self.source.index(
            "agent.acceptance.providerModelCapabilityMismatch",
            model_persistence,
        )
        projection_load = self.source.index(
            "await agentStore.loadModels()",
            model_verification,
        )
        topic_update = self.source.index(
            "await useAgentTopicStore.getState().setTopicModel",
            projection_load,
        )
        configured_result = self.source.index(
            "return { configured: true",
            topic_update,
        )

        self.assertLess(model_readback, projection_load)
        self.assertLess(model_persistence, model_verification)
        self.assertLess(model_verification, projection_load)
        self.assertLess(projection_load, topic_update)
        self.assertLess(topic_update, configured_result)
        self.assertNotIn(
            "updateAgentProfile",
            self.source[ensure_provider:configured_result],
        )
        self.assertIn("model.provider_id === providerId", self.source)

    def test_agent_crud_uses_authenticated_station_authority(self) -> None:
        application = DESKTOP_AGENT_CRUD.read_text(encoding="utf-8")
        commands = DESKTOP_AGENT_COMMANDS.read_text(encoding="utf-8")

        for endpoint in (
            '"/sub-agent/agent/list"',
            '"/sub-agent/agent/get"',
            '"/sub-agent/agent/create"',
            '"/sub-agent/agent/update"',
            '"/sub-agent/agent/delete"',
        ):
            with self.subTest(endpoint=endpoint):
                self.assertIn(endpoint, application)

        self.assertIn("fn token_for_cmd", commands)
        commands = re.sub(r"\s+", " ", commands)
        self.assertIn("agents_list(state.station.client(), &actor_ptid, &token)", commands)
        self.assertIn(
            "agents_update(state.station.client(), &actor_ptid, &token, input)",
            commands,
        )
        self.assertNotIn('agents_list("")', commands)

    def test_native_auth_binds_gateway_session_before_agent_commands(self) -> None:
        gateway = DESKTOP_HTTP_GATEWAY.read_text(encoding="utf-8")
        auth_service = DESKTOP_AUTH_SERVICE.read_text(encoding="utf-8")
        gateway = re.sub(r"\s+", " ", gateway)
        auth_service = re.sub(r"\s+", " ", auth_service)

        self.assertIn(
            "bind_gateway_auth_result( state, app_auth::access_submit_login(&state.station, input, state), )",
            gateway,
        )
        self.assertNotIn('"auth_login" =>', gateway)
        self.assertIn(
            '"station_binding_complete" =>',
            gateway,
        )
        self.assertIn(
            "station_binding_complete_authenticated(",
            gateway,
        )
        self.assertIn(
            "app_auth::auth_restore_session_for_device( state.station.client(), state, app_auth::DESKTOP_SESSION_CLASS, )",
            gateway,
        )
        self.assertIn(
            "input.device_type = Some(app_auth::DESKTOP_SESSION_CLASS.to_string())",
            gateway,
        )
        self.assertIn("state.sessions.unbind(HTTP_GATEWAY_SESSION_LABEL)", gateway)
        self.assertIn('.unwrap_or(DESKTOP_SESSION_CLASS)', auth_service)
        self.assertIn(
            'auth_restore_session_for_device(station_client, state, DESKTOP_SESSION_CLASS)',
            auth_service,
        )
        self.assertIn('const DESKTOP_SESSION_CLASS: &str = "desktop"', auth_service)
        self.assertNotIn('"desktop-native"', gateway)

    def test_gateway_model_delete_uses_station_provider_owner(self) -> None:
        gateway = DESKTOP_HTTP_GATEWAY.read_text(encoding="utf-8")
        start = gateway.index('"model_delete" =>')
        end = gateway.index('"model_discover" =>', start)
        model_delete = gateway[start:end]

        self.assertIn("token_from_state(state)", model_delete)
        self.assertIn("app_provider::model_delete(", model_delete)
        self.assertNotIn("models module removed", model_delete)

    def test_harness_exposes_r6_production_actions_and_readback(self) -> None:
        for method in (
            "logout",
            "getRuntimeSnapshot",
            "getConversationReadback",
        ):
            with self.subTest(method=method):
                self.assertIn(method, self.source)

    def test_runtime_snapshot_preserves_typed_error_details(self) -> None:
        start = self.source.index("async getRuntimeSnapshot()")
        end = self.source.index("async getCoreLifecycleAgentState()", start)
        snapshot = self.source[start:end]

        self.assertIn("typedError: assistant.typedError", snapshot)
        self.assertIn("details: { ...assistant.typedError.details }", snapshot)

    def test_harness_exposes_foundation_group_one_actions(self) -> None:
        for method in (
            "getFoundationAgentState",
            "getFoundationCapabilitySessions",
            "uploadFoundationAttachmentBytes",
            "resolveFoundationAttachmentObject",
            "getFoundationAttachmentRuntimeReadiness",
            "captureFoundationRuntimeState",
            "setFoundationLocale",
            "createFoundationConversation",
            "selectFoundationConversation",
            "submitFoundationTurns",
            "updateFoundationConversation",
            "archiveFoundationConversation",
            "restoreFoundationConversation",
            "retryFoundationTurn",
            "regenerateFoundationTurn",
            "editAndResendFoundationMessage",
            "selectFoundationBranch",
            "getFoundationTurnEvidence",
            "submitFoundationFeedback",
            "stopFoundationTurn",
        ):
            with self.subTest(method=method):
                self.assertIn(method, self.source)

    def test_active_mutation_conflict_uses_production_profile_and_recovery(self) -> None:
        attestation_start = self.source.index(
            "async function runFoundationDirectAttestationTurn"
        )
        scenario_start = self.source.index(
            "async function runFoundationActiveMutationConflictScenario"
        )
        attestation = self.source[attestation_start:scenario_start]
        scenario_end = self.source.index(
            "async function buildDirectRuntimeAttestation",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("store.createAgent(", scenario)
        self.assertIn("api.updateAgent(disposable.id", scenario)
        self.assertIn("updateAgentProfile(disposable.id", scenario)
        self.assertIn("[data-pt-agent-profile-conflict]", scenario)
        self.assertIn("[data-pt-agent-profile-reload]", scenario)
        self.assertIn("reloadElement.click()", scenario)
        self.assertIn("await api.getAgent(disposable.id)", scenario)
        self.assertIn("await api.deleteAgent(disposable.id)", scenario)
        self.assertIn("await api.setSelectedAgent(priorSelection)", scenario)
        self.assertIn("runFoundationDirectAttestationTurn({", scenario)
        self.assertIn("api.createAgentConversation({", attestation)
        self.assertIn("withFoundationCapabilitiesDisabled(", attestation)
        self.assertIn("startObservedFoundationTurn({", attestation)
        self.assertIn("thinkingMode: 'disabled'", attestation)
        self.assertIn(
            "await cleanupFoundationToolConversation(",
            attestation,
        )

        direct_probe_start = self.source.index("async foundationDirectProbe")
        active_dispatch_start = self.source.index(
            "if (cell === 'BASE-ACTIVE_MUTATION_CONFLICT')",
            direct_probe_start,
        )
        active_dispatch_end = self.source.index(
            "if (cell === 'BASE-APPROVAL_DENIED')",
            active_dispatch_start,
        )
        active_dispatch = self.source[active_dispatch_start:active_dispatch_end]
        self.assertIn(
            "preparedConversationId = scenario.conversationId",
            active_dispatch,
        )
        self.assertIn("preparedTurnId = scenario.turnId", active_dispatch)
        self.assertNotIn("chatState.currentSessionKey", active_dispatch)

        current_conversation = self.source[
            self.source.index("const currentConversationId =", direct_probe_start):
            self.source.index(
                "const [conversationReadback, turnQueue]",
                direct_probe_start,
            )
        ]
        self.assertIn(
            "cell === 'BASE-ACTIVE_MUTATION_CONFLICT'",
            current_conversation,
        )
        self.assertIn("? preparedConversationId", current_conversation)
        self.assertIn(
            ": preparedConversationId ?? chatState.currentSessionKey",
            current_conversation,
        )
        cleanup_start = self.source.index(
            "} catch (error) {",
            self.source.index("return evidenceValue({", direct_probe_start),
        )
        cleanup_end = self.source.index(
            "async foundationNonAdvertisementProbe",
            cleanup_start,
        )
        failure_cleanup = self.source[cleanup_start:cleanup_end]
        self.assertIn(
            "cell === 'BASE-ACTIVE_MUTATION_CONFLICT'",
            failure_cleanup,
        )
        self.assertIn(
            "await deleteFoundationConversation(preparedConversationId)",
            failure_cleanup,
        )
        self.assertIn("activeMutationCleanup.conversationDeleted === true", self.source)
        self.assertNotIn("mock", scenario.lower())

    def test_forbidden_actor_uses_two_actor_station_rejection_and_recovery(
        self,
    ) -> None:
        owner_start = self.source.index(
            "async function prepareFoundationForbiddenActorOwner"
        )
        scenario_end = self.source.index(
            "async function runFoundationCancelledScenario",
            owner_start,
        )
        scenario = self.source[owner_start:scenario_end]

        self.assertIn("visibility: 'private'", scenario)
        self.assertIn("api.createAgentConversation({", scenario)
        self.assertIn("runFoundationForbiddenActorAttempt({", scenario)
        self.assertIn("OWNERSHIP_FORBIDDEN_ACTOR", scenario)
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn("requireRuntimeEvent?: boolean", scenario)
        self.assertIn("input.requireRuntimeEvent === false", scenario)
        self.assertIn(
            "rejectedRef.current !== null || errorEventRef.current !== null",
            scenario,
        )
        self.assertIn(
            "agent.acceptance.foundationForbiddenActorWaitFailed",
            scenario,
        )
        self.assertIn("actorMatchesOwner", scenario)
        self.assertIn("actorMatchesReceiver", scenario)
        self.assertIn("rejectionCallbackErrorCode", scenario)
        self.assertIn("lastSourceTransport", scenario)
        self.assertIn("bufferedMessageErrors", scenario)
        self.assertIn("operationErrorMessage", scenario)
        self.assertIn("operationRunState", scenario)
        self.assertIn("api.getAgentConversation(input.conversationId)", scenario)
        self.assertIn("requireRuntimeEvent: false", scenario)
        self.assertIn(
            "? projectAgentTypedErrorPayload(outcome)",
            scenario,
        )
        self.assertIn(
            "? projectAgentTypedErrorPayload(errorEvent.data)",
            scenario,
        )
        self.assertIn(
            "stableJson(projectedOutcome) !== stableJson(projectedRuntimeOutcome)",
            scenario,
        )
        self.assertNotIn(
            "stableJson(normalizeProjectedStationPayload(outcome))",
            scenario,
        )
        self.assertIn("rejectionHash: await sha256Hex(stableJson(", scenario)
        self.assertIn("projectedOutcome,", scenario)
        self.assertIn("sourceHash: first.rejectionHash", scenario)
        self.assertIn("replayHash: replayed.rejectionHash", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="switch-account"]',
            scenario,
        )
        self.assertIn("recovery.click()", scenario)
        self.assertIn("identityRuntime.getSnapshot().phase.kind === 'accountGate'", scenario)
        self.assertIn("foundationExecutionSnapshot(", scenario)
        self.assertIn("deleteFoundationConversation(", scenario)
        self.assertIn("api.deleteAgent(", scenario)
        self.assertIn("deletionCode === 'CONVERSATION_DELETED'", scenario)
        self.assertIn("isFoundationResourceNotFound(error)", scenario)
        self.assertIn("runtimeEvent: first.runtimeEvent", scenario)
        self.assertIn(
            "(error as { code?: unknown }).code === 'NOT_FOUND'",
            self.source,
        )
        replay = scenario.index(
            "const replayed = await runFoundationForbiddenActorAttempt"
        )
        receiver_replay_restore = scenario.index(
            "await useChatStore.getState().selectSession(resourceId);",
            scenario.index("const first = await runFoundationForbiddenActorAttempt"),
        )
        receiver_restore = scenario.index(
            "await useChatStore.getState().selectSession(resourceId);",
            replay,
        )
        receiver_wait = scenario.index(
            "'forbidden actor receiver'",
            receiver_restore,
        )
        self.assertLess(receiver_replay_restore, replay)
        self.assertLess(replay, receiver_restore)
        self.assertLess(receiver_restore, receiver_wait)
        self.assertNotIn("mock", scenario.lower())

        direct_probe_start = self.source.index("async foundationDirectProbe")
        direct_probe = self.source[direct_probe_start:]
        self.assertIn("if (cell === 'BASE-FORBIDDEN_ACTOR')", direct_probe)
        self.assertIn("runFoundationDirectAttestationTurn({", direct_probe)
        self.assertIn("foundationForbiddenActorCleanup", direct_probe)
        self.assertIn("foundationForbiddenActorStation", direct_probe)

    def test_incompatible_capability_uses_station_readiness_and_model_recovery(
        self,
    ) -> None:
        fixture_start = self.source.index(
            "async function createFoundationDisposableRuntimeFixture"
        )
        fixture_end = self.source.index(
            "async function runFoundationIncompatibleCapabilityScenario",
            fixture_start,
        )
        fixture = self.source[fixture_start:fixture_end]
        self.assertIn(
            "const providerPrefix = 'mca-fx-';",
            fixture,
        )
        self.assertIn(
            "const requestedProviderId = `${providerPrefix}${suffix}`;",
            fixture,
        )
        self.assertIn("await api.createProvider({", fixture)
        self.assertIn(
            "fixture.providerId.startsWith(fixture.providerPrefix)",
            fixture,
        )
        self.assertNotIn("const providerId = 'ollama'", fixture)

        scenario_start = self.source.index(
            "async function runFoundationIncompatibleCapabilityScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationCancelledScenario",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]
        self.assertIn(
            "createFoundationDisposableRuntimeFixture(",
            scenario,
        )
        self.assertIn("const fixtureProviderId = runtimeFixture.providerId", scenario)
        self.assertIn("const fixtureModelId = runtimeFixture.modelId", scenario)
        self.assertIn(
            "deleteFoundationDisposableRuntimeFixture(runtimeFixture)",
            scenario,
        )
        self.assertNotIn("sourceProvider.api_key", scenario)
        self.assertIn("foundationToolFixture(disposableAgentId, 'secondary')", scenario)
        self.assertIn("'native-tools'", scenario)
        self.assertIn("CAPABILITY_READINESS_STATE_UNAVAILABLE", scenario)
        self.assertIn("'runtime_capability_unavailable'", scenario)
        self.assertIn("runFoundationIncompatibleCapabilityAttempt({", scenario)
        self.assertEqual(
            scenario.count("runFoundationIncompatibleCapabilityAttempt({"),
            1,
        )
        self.assertIn("foundationStationReplayReadback({", scenario)
        self.assertIn("foundationIncompatibleExecutionSnapshot(", scenario)
        self.assertIn(
            "diagnosticReplayStatus === AgentTurnStatus.FAILED",
            scenario,
        )
        self.assertIn("diagnosticAttemptCount === 1", scenario)
        self.assertIn("diagnosticRuntimeSnapshotPresent", scenario)
        self.assertIn(
            "const turnDelta = Math.max(",
            scenario,
        )
        self.assertIn(
            '[data-pt-agent-message-error-recovery="choose-compatible-model"]',
            scenario,
        )
        self.assertIn(
            "`[data-pt-agent-profile-model=\"${disposableAgentId}\"]`",
            scenario,
        )
        self.assertIn("api.deleteAgent(disposableAgentId)", scenario)
        self.assertIn(
            "conversation.status === 'deleted'",
            scenario,
        )
        self.assertGreaterEqual(
            scenario.count("isFoundationResourceNotFound(error)"),
            2,
        )
        binding_delete_readback = scenario.index(
            "'binding-delete-readback-completed'",
        )
        agent_delete = scenario.index(
            "cleanupStage = 'agent-delete'",
        )
        self.assertLess(binding_delete_readback, agent_delete)
        self.assertIn(
            "cleanup.capabilityBindingRemoved = capabilityBindingRemoved",
            scenario,
        )
        self.assertNotIn("bindingReadbackErrorCode", scenario)
        self.assertIn(
            "'readiness-readback-boundary'",
            scenario,
        )
        self.assertNotIn("api.updateAgent(", scenario)
        self.assertNotIn("api.updateModel(", scenario)
        self.assertNotIn("mock", scenario.lower())

        direct_probe_start = self.source.index("async foundationDirectProbe")
        direct_probe = self.source[direct_probe_start:]
        self.assertIn(
            "if (cell === 'BASE-INCOMPATIBLE_CAPABILITY')",
            direct_probe,
        )
        self.assertIn("foundationIncompatibleCapabilityCleanup", direct_probe)
        self.assertIn("foundationIncompatibleCapabilityStation", direct_probe)

    def test_cancelled_uses_station_owned_payload_replay_and_cleanup(self) -> None:
        scenario_start = self.source.index(
            "async function runFoundationCancelledScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationDirectAttestationTurn",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("startObservedFoundationTurn({", scenario)
        self.assertIn("thinkingMode: 'disabled'", scenario)
        self.assertIn("api.cancelAgentTurn(turnId)", scenario)
        self.assertIn("foundationCancellationLostRace", scenario)
        self.assertIn("const maxCancellationAttempts = 2", scenario)
        self.assertIn("terminalRaceStatuses.push", scenario)
        self.assertIn("terminalRaceCount:", scenario)
        self.assertIn(
            "'agent.acceptance.foundationCancellationWindowUnavailable'",
            scenario,
        )
        self.assertLess(
            scenario.index(
                "await deleteFoundationConversation(conversation.conversation_id)",
            ),
            scenario.index("'cancel-window-retry'"),
        )
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn(
            "foundationCancellationSnapshotIdentityMismatch",
            scenario,
        )
        self.assertIn("snapshotDelivery.transport !== 'station-sse'", scenario)
        self.assertIn("waitForFoundationDiagnosticReplay(", scenario)
        self.assertIn("AgentTurnStatus.CANCELLED", scenario)
        self.assertIn("foundationStationReplayReadback({", scenario)
        live_projection = scenario.index("applyRecoveredTurnEvent(")
        live_reconciliation = scenario.index(
            "await useChatStore.getState().reconcileRecoveredTurn(",
            live_projection,
        )
        live_receiver = scenario.index(
            "const liveReceiver = await foundationCancelledReceiverSnapshot(",
            live_reconciliation,
        )
        self.assertLess(live_projection, live_reconciliation)
        self.assertLess(live_reconciliation, live_receiver)
        self.assertIn(
            "terminalReasonFromStreamData(terminalEvent.data)",
            scenario,
        )
        self.assertIn(
            "terminalReasonFromStreamData(\n"
            "            authoritativeSnapshot.data,\n"
            "          )",
            scenario,
        )
        self.assertGreaterEqual(scenario.count("messages: []"), 2)
        self.assertIn("reconcileRecoveredTurn(", scenario)
        self.assertIn("Foundation live cancellation receiver", scenario)
        self.assertIn("Foundation reloaded cancellation receiver", scenario)
        self.assertIn("Foundation replayed cancellation receiver", scenario)
        self.assertIn("onSnapshot:", scenario)
        self.assertIn("data-pt-agent-terminal-status", self.source)
        self.assertIn("data-pt-agent-error-type", self.source)
        self.assertIn("data-pt-agent-error-resource-id", self.source)
        self.assertIn("data-pt-agent-message-error-text", self.source)
        self.assertIn("data-pt-agent-message-error-recovery", self.source)
        self.assertIn("await cleanupFoundationToolConversation(", scenario)
        self.assertIn("if (cell === 'BASE-CANCELLED')", self.source)
        direct_probe = self.source[self.source.index("async foundationDirectProbe") :]
        cancellation_cleanup = (
            "cell === 'BASE-INVALID_RESOURCE_REF'\n"
            "          || cell === 'BASE-CANCELLED'"
        )
        self.assertIn(cancellation_cleanup, direct_probe)
        self.assertLess(
            direct_probe.index(
                "clearFoundationLocalConversationProjection(currentConversationId)",
                direct_probe.index(cancellation_cleanup),
            ),
            direct_probe.index(
                "await deleteFoundationConversation(\n"
                "          currentConversationId,\n"
                "        )",
                direct_probe.index(cancellation_cleanup),
            ),
        )
        self.assertIn("localProjectionCleared:", direct_probe)
        self.assertIn(
            "useChatStore.getState().operations[currentConversationId]",
            direct_probe,
        )
        self.assertIn(
            "useChatStore.getState().sessionBuffers[currentConversationId]",
            direct_probe,
        )
        self.assertNotIn("mock", scenario.lower())

    def test_context_overflow_uses_pre_admission_product_path(self) -> None:
        scenario_start = self.source.index(
            "async function runFoundationContextOverflowScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationF06Prepare",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("useChatStore.getState().sendMessage(", scenario)
        self.assertIn("max_input_tokens: 64", scenario)
        self.assertIn("payload.data.error_type !== 'CONTEXT_OVERFLOW'", scenario)
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn(
            "foundationContextOverflowSourceIdentityMismatch",
            scenario,
        )
        self.assertIn(
            'data-pt-agent-message-error-recovery="reduce-context"',
            scenario,
        )
        self.assertIn("document.activeElement === textarea", scenario)
        self.assertIn("await setFoundationComposerDraft(", scenario)
        self.assertIn(
            "useChatStore.getState().fillComposer(value)",
            self.source,
        )
        self.assertIn(
            "useChatStore.getState().composerFill === null",
            self.source,
        )
        self.assertNotIn("HTMLTextAreaElement.prototype", scenario)
        self.assertIn("providerExecutionDelta", scenario)
        self.assertIn("messageDelta", scenario)
        self.assertIn("queueDelta", scenario)
        self.assertIn("conversationVersionAfter", scenario)
        receiver_snapshot = scenario.index("const receiverErrorVisible")
        projection_cleanup = scenario.index(
            "clearFoundationLocalConversationProjection(",
            receiver_snapshot,
        )
        composer_cleanup = scenario.index(
            "'context overflow composer cleanup'",
            projection_cleanup,
        )
        self.assertLess(receiver_snapshot, projection_cleanup)
        self.assertLess(projection_cleanup, composer_cleanup)
        self.assertIn(
            "const cleanupTextarea = await setFoundationComposerDraft(",
            scenario,
        )
        self.assertIn(
            "draftCleared: cleanupTextarea.value === ''",
            scenario,
        )
        self.assertIn("errorVisible: receiverErrorVisible", scenario)
        self.assertIn("errorText: receiverErrorText", scenario)
        self.assertIn("recoveryVisible: receiverRecoveryVisible", scenario)
        self.assertIn("recoveryText: receiverRecoveryText", scenario)
        self.assertIn("await deleteFoundationConversation(", scenario)
        self.assertIn("if (cell === 'BASE-CONTEXT_OVERFLOW')", self.source)
        self.assertNotIn("BASE-CONTEXT-OVERFLOW", self.source)
        self.assertNotIn("mock", scenario.lower())

    def test_invalid_reference_uses_reject_remove_and_resend_product_path(
        self,
    ) -> None:
        scenario_start = self.source.index(
            "async function runFoundationInvalidReferenceScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationDuplicateConflictScenario",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("useChatStore.getState().sendMessage(", self.source)
        self.assertIn("[data-pt-agent-composer-send]", scenario)
        self.assertIn("CONTEXT_INVALID_REFERENCE", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="remove-reference"]',
            scenario,
        )
        self.assertIn("removalAction.click()", scenario)
        self.assertIn("textarea.value === correctedDraft", scenario)
        self.assertIn("composerFocusedAfterRemoval", scenario)
        self.assertIn("successfulAssistantCount", scenario)
        self.assertIn("successfulAssistantPeakCount", scenario)
        self.assertIn("successfulAssistantOptimistic", scenario)
        self.assertIn(
            "'invalid reference canonical assistant receiver'",
            scenario,
        )
        station_convergence = scenario.index(
            "await waitForFoundationCanonicalAssistantReadback({"
        )
        projection_sync = scenario.index(
            "await useChatStore.getState().syncMessages();",
            station_convergence,
        )
        canonical_projection = scenario.index(
            "'invalid reference canonical assistant response'",
            projection_sync,
        )
        self.assertLess(station_convergence, projection_sync)
        self.assertLess(projection_sync, canonical_projection)
        readback_start = self.source.index(
            "async function waitForFoundationCanonicalAssistantReadback"
        )
        readback_end = self.source.index(
            "async function foundationTurnEvidence",
            readback_start,
        )
        readback = self.source[readback_start:readback_end]
        self.assertIn("matching.length === 1", readback)
        self.assertIn(
            "String(message.status).toLowerCase() === 'completed'",
            readback,
        )
        self.assertIn(
            "message.content.trim() === input.expectedContent",
            readback,
        )
        self.assertIn(
            "'Return only the exact ASCII token below.'",
            scenario,
        )
        self.assertIn(
            "'Do not translate it or add quotes, punctuation, Markdown, or "
            "other text.'",
            scenario,
        )
        self.assertIn("{ thinkingMode: 'disabled' }", scenario)
        self.assertIn("await restoreThinkingMode()", scenario)
        self.assertIn("foundationExecutionSnapshot(", scenario)
        self.assertIn("foundationConversationReadback(", scenario)
        self.assertIn("successfulProviderExecutionDelta", scenario)
        self.assertIn("await cleanupFoundationToolConversation(", scenario)
        self.assertIn("if (cell === 'BASE-INVALID_REFERENCE')", self.source)
        self.assertNotIn("mock", scenario.lower())

    def test_development_invalid_resource_reference_uses_real_file_tool_path(
        self,
    ) -> None:
        scenario_start = self.source.index(
            "async function runDevelopmentInvalidResourceReferenceScenario"
        )
        scenario_end = self.source.index(
            "function firstToolApprovalOutcome",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("toolName: 'local_file_read'", scenario)
        self.assertIn("fixture.manifest.capabilityId !== 'filesystem.read'", scenario)
        self.assertIn("path: `missing-${input.sampleId", scenario)
        chat_surface = scenario.index(
            "setAgentSurface(agent.name, 'chat')",
        )
        turn_start = scenario.index("await startFoundationToolTurn({")
        self.assertLess(chat_surface, turn_start)
        self.assertIn("'invalid-resource Agent chat surface'", scenario)
        self.assertIn(
            '[data-pt-agent-tool-decision="approve"]',
            scenario,
        )
        self.assertIn("'invalid-resource ToolCall receiver'", scenario)
        self.assertIn("approve.click()", scenario)
        self.assertIn("CLIENT_INVALID_RESOURCE_REFERENCE", scenario)
        self.assertIn("agent.errors.invalidResourceReference", scenario)
        self.assertIn(
            "findVisibleInvalidResourceErrorSurface",
            scenario,
        )
        canonical_readback = scenario.index(
            "const readback = await foundationConversationReadback(",
        )
        receiver_reconciliation = scenario.index(
            "await useChatStore.getState().syncMessages();",
            canonical_readback,
        )
        current_surface = scenario.index(
            "let errorSurface = findVisibleInvalidResourceErrorSurface();",
            receiver_reconciliation,
        )
        self.assertLess(canonical_readback, receiver_reconciliation)
        self.assertLess(receiver_reconciliation, current_surface)
        self.assertIn("'invalid-resource current error surface'", scenario)
        self.assertIn(
            '[data-pt-agent-message-error-recovery="choose-resource-again"]',
            scenario,
        )
        self.assertIn("[data-pt-agent-resource-picker]", scenario)
        self.assertIn("pickerActivationCount === 1", scenario)
        self.assertIn("zeroResourceRead", scenario)
        self.assertIn("zeroLocalSideEffect", scenario)
        self.assertIn("zeroProviderContinuation", scenario)
        self.assertIn("replayEqual", scenario)
        self.assertIn("noAutomaticResend", scenario)
        self.assertIn("await cleanupFoundationToolConversation(", scenario)
        self.assertIn(
            "async runDevelopmentInvalidResourceReference",
            self.source,
        )
        resolver_start = self.source.index(
            "async resolveFoundationInvalidResourceExecutorTarget"
        )
        resolver_end = self.source.index(
            "async getFoundationClientExecutorCounters",
            resolver_start,
        )
        resolver = self.source[resolver_start:resolver_end]
        self.assertIn("toolName: 'local_file_read'", resolver)
        self.assertIn(
            "if (cell === 'BASE-INVALID_RESOURCE_REF')",
            self.source,
        )
        scenario_runner = FOUNDATION_SCENARIO_RUNNER.read_text(
            encoding="utf-8",
        )
        self.assertIn(
            "class FoundationInvalidResourceReferenceCoordinator",
            scenario_runner,
        )
        self.assertIn(
            '"runDevelopmentInvalidResourceReference"',
            scenario_runner,
        )
        self.assertIn(
            '"deferConversationCleanup": True',
            scenario_runner,
        )
        self.assertNotIn("foundationDirectProbe", scenario)
        self.assertNotIn("mock", scenario.lower())

    def test_client_permission_denied_uses_native_lease_and_real_recovery(
        self,
    ) -> None:
        scenario_start = self.source.index(
            "async function runDevelopmentClientPermissionDeniedScenario"
        )
        cleanup_start = self.source.index(
            "async function cleanupFoundationPermissionDeniedScenario"
        )
        cleanup = self.source[cleanup_start:scenario_start]
        scenario_end = self.source.index(
            "function firstToolApprovalOutcome",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]
        resolver_start = self.source.index(
            "async resolveFoundationInvalidResourceExecutorTarget"
        )
        resolver_end = self.source.index(
            "async getFoundationClientExecutorCounters",
            resolver_start,
        )
        resolver = self.source[resolver_start:resolver_end]
        direct_probe_start = self.source.index("async foundationDirectProbe")
        direct_probe = self.source[direct_probe_start:]
        scenario_runner = FOUNDATION_SCENARIO_RUNNER.read_text(
            encoding="utf-8",
        )

        self.assertIn("toolName: 'local_file_read'", scenario)
        self.assertIn("CapabilityApprovalPolicy.AUTO", scenario)
        self.assertIn("CAPABILITY_PERMISSION_STATE_DENIED", scenario)
        self.assertIn("CAPABILITY_PERMISSION_KIND_FILESYSTEM", scenario)
        self.assertIn("CLIENT_PERMISSION_DENIED", scenario)
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn(
            "projectAgentTurnOutcomeErrorPayload(terminalEvent.data)",
            scenario,
        )
        self.assertIn(
            "projectAgentTypedErrorPayload(terminalEvent.data)",
            scenario,
        )
        self.assertNotIn(
            "terminalEvent.data.outcome_error ?? terminalEvent.data",
            scenario,
        )
        self.assertIn(
            '[data-pt-agent-message-error-recovery="open-permission-settings"]',
            scenario,
        )
        self.assertIn(
            '[data-pt-agent-capability-permission-kind="filesystem"]',
            scenario,
        )
        self.assertIn("foundationStationReplayReadback(", scenario)
        self.assertIn("foundationIncompatibleExecutionSnapshot(", scenario)
        self.assertIn("providerContinuationCount", scenario)
        self.assertIn("localCapabilityCount", scenario)
        self.assertIn("receiverPlatform: 'secondary' | 'desktop_app'", scenario)
        self.assertIn("const receiverPlatform = input.receiverPlatform", scenario)
        self.assertNotIn("'__TAURI_INTERNALS__' in window", scenario)
        self.assertIn(
            "async runDevelopmentClientPermissionDenied",
            self.source,
        )
        self.assertIn(
            "async abortFoundationClientPermissionDenied",
            self.source,
        )
        self.assertIn("targetPermission:", resolver)
        self.assertIn("targetPermissionKind:", resolver)
        self.assertIn(
            "case 'BASE-PERMISSION_DENIED':",
            self.source,
        )
        self.assertIn(
            "cleanupFoundationPermissionDeniedScenario({",
            direct_probe,
        )
        self.assertEqual(
            cleanup.count(
                "clearFoundationLocalConversationProjection(conversationId)"
            ),
            2,
        )
        self.assertLess(
            cleanup.index("await cleanupFoundationToolConversation("),
            cleanup.rindex(
                "clearFoundationLocalConversationProjection(conversationId)"
            ),
        )
        self.assertIn(
            "class FoundationPermissionDeniedCoordinator",
            scenario_runner,
        )
        self.assertIn(
            '"runDevelopmentClientPermissionDenied"',
            scenario_runner,
        )
        self.assertIn(
            '"receiverPlatform": probe_input.platform',
            scenario_runner,
        )
        self.assertIn(
            '"control": "permissionDenied"',
            scenario_runner,
        )
        self.assertIn(
            '"control": "permissionGranted"',
            scenario_runner,
        )
        self.assertNotIn("foundationDirectProbe", scenario)
        self.assertNotIn("mock", scenario.lower())

    def test_duplicate_conflict_uses_typed_open_original_recovery_path(
        self,
    ) -> None:
        scenario_start = self.source.index(
            "async function runFoundationDuplicateConflictScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationCredentialMissingScenario",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]
        desktop_api = DESKTOP_API.read_text(encoding="utf-8")
        assistant_message = DESKTOP_ASSISTANT_MESSAGE.read_text(
            encoding="utf-8"
        )

        direct_probe_start = self.source.index("async foundationDirectProbe")
        direct_probe = self.source[direct_probe_start:]
        chat_surface = direct_probe.index(
            "agentState.setAgentSurface(agent.name, 'chat')",
        )
        duplicate_scenario = direct_probe.index(
            "runFoundationDuplicateConflictScenario({",
        )
        self.assertLess(chat_surface, duplicate_scenario)
        self.assertIn(
            "'Foundation direct-probe Agent chat surface'",
            direct_probe,
        )
        self.assertIn("clientIdempotencyKey: idempotencyKey", scenario)
        self.assertIn("ADMISSION_DUPLICATE_CONFLICT", scenario)
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn(
            "foundationDuplicateConflictSourceIdentityMismatch",
            scenario,
        )
        self.assertIn(
            '[data-pt-agent-message-error-recovery="open-original"]',
            scenario,
        )
        self.assertIn("recoveryAction.click()", scenario)
        self.assertIn("openedView.turnId === originalTurnId", scenario)
        self.assertIn(
            "existingCommandId: rejectedDetails.existing_command_id",
            scenario,
        )
        for delta in (
            "turnDelta",
            "messageDelta",
            "queueDelta",
            "providerExecutionDelta",
        ):
            with self.subTest(delta=delta):
                self.assertIn(delta, scenario)
        self.assertIn(
            "case 'BASE-DUPLICATE_CONFLICT':",
            self.source,
        )
        self.assertIn(
            "return evaluateBaseDuplicateConflict(ctx)",
            self.source,
        )
        self.assertIn(
            "error?.error_type === 'ADMISSION_DUPLICATE_CONFLICT'",
            desktop_api,
        )
        self.assertIn(
            "label: 'agent.recovery.openOriginal'",
            desktop_api,
        )
        self.assertIn(
            "message.resolution.type === 'openOriginal'",
            assistant_message,
        )
        self.assertIn("handleOpenOriginal", assistant_message)
        self.assertNotIn("mock", scenario.lower())

    def test_credential_missing_uses_typed_pre_admission_recovery_path(
        self,
    ) -> None:
        scenario_start = self.source.index(
            "async function runFoundationCredentialMissingScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationF06Prepare",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]
        desktop_api = DESKTOP_API.read_text(encoding="utf-8")
        assistant_message = DESKTOP_ASSISTANT_MESSAGE.read_text(
            encoding="utf-8"
        )

        self.assertIn("provider.requires_api_key", scenario)
        self.assertIn("provider.has_api_key", scenario)
        self.assertIn("providerConfiguredBefore: false", scenario)
        self.assertIn("useChatStore.getState().sendMessage(", scenario)
        self.assertIn("PROVIDER_CREDENTIAL_MISSING", scenario)
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn(
            "foundationCredentialMissingSourceIdentityMismatch",
            scenario,
        )
        self.assertIn(
            '[data-pt-agent-message-error-recovery="configure-credential"]',
            scenario,
        )
        self.assertIn("recoveryAction.click()", scenario)
        for delta in (
            "turnDelta",
            "messageDelta",
            "queueDelta",
            "providerExecutionDelta",
        ):
            with self.subTest(delta=delta):
                self.assertIn(delta, scenario)
        self.assertIn("beforeHash === afterHash", self.source)
        self.assertIn("await deleteFoundationConversation(", scenario)
        self.assertIn("await api.deleteAgent(disposableAgentId)", scenario)
        self.assertIn("await api.setSelectedAgent(priorSelection)", scenario)
        self.assertIn(
            "case 'BASE-CREDENTIAL_MISSING':",
            self.source,
        )
        self.assertIn(
            "return evaluateBaseCredentialMissing(ctx)",
            self.source,
        )
        self.assertIn(
            "error?.error_type === 'PROVIDER_CREDENTIAL_MISSING'",
            desktop_api,
        )
        self.assertIn(
            "label: 'agent.recovery.configureCredential'",
            desktop_api,
        )
        self.assertIn(
            "message.resolution.type === 'openProviderSettings'",
            assistant_message,
        )
        recovery = assistant_message[
            assistant_message.index("if (message.resolution!.type === 'openProviderSettings')"):
            assistant_message.index("if (message.resolution!.type === 'openOriginal')")
        ]
        self.assertIn("resolveStationDashboardUrl(await api.stationList())", recovery)
        self.assertIn("if (!dashboardUrl)", recovery)
        self.assertIn("dashboardUnavailable", recovery)
        self.assertIn("await api.openExternalUrl(dashboardUrl)", recovery)
        self.assertIn(
            "t(message.resolution.label, { ns: 'agent' })",
            assistant_message,
        )
        self.assertIn(
            "await api.resolveErrorAction(message.resolution!)",
            assistant_message,
        )
        self.assertNotIn("mock", scenario.lower())

    def test_approval_denied_uses_product_action_and_station_readback(self) -> None:
        scenario_start = self.source.index(
            "async function runFoundationApprovalDeniedScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationApprovalExpiredScenario",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("CapabilityApprovalPolicy.MANUAL", scenario)
        self.assertIn("waitForToolApprovalEvent(turn)", scenario)
        self.assertIn(
            'data-pt-agent-tool-recovery="continue-without-tool"',
            scenario,
        )
        self.assertIn("recovery.click()", scenario)
        self.assertIn("waitForFoundationToolFacts(", scenario)
        self.assertIn("foundationToolSideEffectCount(", scenario)
        self.assertIn("api.submitAgentToolDecision({", scenario)
        self.assertNotIn("mock", scenario.lower())

    def test_approval_expired_uses_station_expiry_and_retry_action(self) -> None:
        self.assertNotIn("BASE-APPROVAL-EXPIRED", self.source)
        failure_start = self.source.index(
            "async function foundationApprovalRetryAttemptFailure"
        )
        scenario_start = self.source.index(
            "async function runFoundationApprovalExpiredScenario",
            failure_start,
        )
        failure = self.source[failure_start:scenario_start]
        scenario_end = self.source.index(
            "const FOUNDATION_PNG_BYTES",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("revisionFailure: revisionFailure", failure)
        self.assertIn("projectedVersion", failure)
        self.assertIn("authoritativeVersion", failure)
        self.assertIn("attemptsAfter: attempts.length", failure)
        self.assertIn("attemptErrorCodes: attempts.map", failure)
        self.assertIn("replayTerminalReason:", failure)
        self.assertIn("retryToolFactCount: retryFacts.length", failure)
        self.assertIn("recoveryActionDisabled:", failure)
        self.assertIn(
            "function foundationApprovalRetryStarted",
            failure,
        )
        self.assertIn(
            "if (!diagnosticReplayTerminal(replay)) return false",
            failure,
        )
        self.assertIn(
            "if (attempts.length <= attemptsBefore) return false",
            failure,
        )
        self.assertIn(
            "'agent.acceptance.foundationApprovalRetryAttemptCountInvalid:'",
            failure,
        )
        self.assertIn(
            "'agent.acceptance.foundationApprovalRetryTerminal:'",
            failure,
        )
        self.assertIn("CapabilityApprovalPolicy.MANUAL", scenario)
        self.assertIn("waitForToolApprovalEvent(turn)", scenario)
        self.assertIn("ToolCallStatus.EXPIRED", scenario)
        self.assertIn(
            'data-pt-agent-tool-recovery="request-again"',
            scenario,
        )
        self.assertEqual(
            scenario.count("api.submitAgentToolDecision(\n      decisionIntent"),
            2,
        )
        self.assertEqual(scenario.count("recovery.click()"), 2)
        self.assertIn("foundationApprovalRetryAttemptFailure({", scenario)
        self.assertIn(
            "'approval-expired request-again attempt',\n"
            "        FOUNDATION_TOOL_SETTLEMENT_TIMEOUT_MS,",
            scenario,
        )
        self.assertIn("api.cancelAgentTurn(turn.turnId)", scenario)
        self.assertEqual(
            scenario.count("foundationToolSideEffectCount("),
            3,
        )
        self.assertIn("retryToolStatus: toolStatusName(retryAfter.status)", scenario)
        for counter in (
            "retryExecutionAttemptCount",
            "retrySideEffectCount",
            "retryResultCount",
            "retryContinuationCount",
        ):
            with self.subTest(counter=counter):
                self.assertIn(counter, scenario)
        self.assertNotIn(
            "await useChatStore.getState().syncMessages()",
            scenario,
        )
        self.assertIn("foundationToolExpiryCleanupFailed", scenario)
        self.assertIn("cleanupFoundationToolConversation(", scenario)
        self.assertIn("cell === 'BASE-APPROVAL_EXPIRED'", self.source)
        self.assertIn(
            "|| cell === 'BASE-APPROVAL_EXPIRED'\n"
            "          ? 900_000",
            self.source,
        )
        self.assertNotIn("mock", scenario.lower())

    def test_executor_unavailable_reselects_conversation_before_receiver(
        self,
    ) -> None:
        scenario_start = self.source.index(
            "async function prepareFoundationExecutorUnavailableScenario"
        )
        scenario_end = self.source.index(
            "function executorUnavailableStationFact",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]
        approval = scenario.index(
            "const approval = await waitForToolApprovalEvent(turn);"
        )
        selection = scenario.index(
            "await useChatStore.getState().selectSession(turn.conversationId);",
            approval,
        )
        receiver_wait = scenario.index(
            "'executor-unavailable ToolCall receiver'",
            selection,
        )

        self.assertLess(approval, selection)
        self.assertLess(selection, receiver_wait)

    def test_lease_expired_uses_real_lease_control_and_reconcile(self) -> None:
        scenario_start = self.source.index(
            "async function prepareFoundationLeaseExpiredScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationApprovalDeniedScenario",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]
        supervisor = CAPABILITY_SUPERVISOR.read_text(encoding="utf-8")
        runtime_evidence = DESKTOP_RUNTIME_EVIDENCE.read_text(
            encoding="utf-8"
        )
        desktop_api = DESKTOP_API.read_text(encoding="utf-8")
        assistant_message = DESKTOP_ASSISTANT_MESSAGE.read_text(
            encoding="utf-8"
        )
        chat_store = DESKTOP_CHAT_STORE.read_text(encoding="utf-8")
        tool_turn_start = self.source.index(
            "async function startFoundationToolTurn"
        )
        tool_turn_end = self.source.index(
            "async function runDevelopmentInvalidResourceReferenceScenario",
            tool_turn_start,
        )
        tool_turn = self.source[tool_turn_start:tool_turn_end]
        direct_probe_start = self.source.index(
            "async foundationDirectProbe"
        )
        direct_probe = self.source[direct_probe_start:]

        self.assertIn("prepareFoundationExecutorUnavailableScenario", scenario)
        self.assertIn("waitForFoundationToolFacts(", scenario)
        self.assertEqual(
            scenario.count("diagnosticToolPersistenceStatus("),
            4,
        )
        persistence_status_start = self.source.index(
            "function diagnosticToolPersistenceStatus"
        )
        persistence_status_end = self.source.index(
            "function toolExecutionOwnerName",
            persistence_status_start,
        )
        persistence_status = self.source[
            persistence_status_start:persistence_status_end
        ]
        self.assertIn("status === 'claimed'", persistence_status)
        self.assertIn("'dispatchCommittedAt'", persistence_status)
        self.assertIn("return 'dispatch_committed'", persistence_status)
        self.assertIn("readonly streamId: string;", desktop_api)
        self.assertIn(
            "Object.defineProperty(controller, 'streamId'",
            desktop_api,
        )
        self.assertIn(
            "const streamId = observed.controller.streamId;",
            tool_turn,
        )
        self.assertIn("thinkingMode: input.thinkingMode ?? 'disabled'", tool_turn)
        self.assertIn(
            "label: 'mcp-lifecycle-development',\n"
            "      thinkingMode: 'auto',",
            self.source,
        )
        self.assertNotIn("const streamId = input.streamId;", tool_turn)
        self.assertIn(
            "runtimeEvent: preparedRuntimeEvent.current,",
            direct_probe,
        )
        self.assertIn("sourceDelivery.transport !== 'station-sse'", scenario)
        self.assertIn("foundationLeaseRuntimeIdentityMismatch", scenario)
        self.assertIn(
            'data-pt-agent-message-error-recovery="reconcile"',
            scenario,
        )
        self.assertIn("'lease-expired recovery surface'", scenario)
        self.assertLess(
            scenario.index("const receiverBeforeReconcile ="),
            scenario.index("recovery.click()"),
        )
        self.assertIn("...receiverBeforeReconcile,", scenario)
        self.assertIn(
            "dispatchBaseline: foundationLeaseDispatchSnapshot(",
            scenario,
        )
        self.assertIn(
            "executionClaimIdBefore: dispatchBaseline.executionClaimId",
            scenario,
        )
        self.assertIn(
            "executionAttemptCountAfter: dispatchAfter.executionAttemptCount",
            scenario,
        )
        self.assertIn("recovery.click()", scenario)
        self.assertIn("api.cancelAgentTurn(scenario.turn.turnId)", scenario)
        self.assertIn(
            "restoreFoundationExecutorUnavailableBinding(scenario)",
            scenario,
        )
        self.assertIn("cleanupFoundationLeaseExpiredScenario", scenario)
        measurement_start = self.source.index("const measurementLimitMs =")
        measurement_end = self.source.index(
            "const measurementReport:",
            measurement_start,
        )
        measurement = self.source[measurement_start:measurement_end]
        self.assertIn("cell === 'BASE-LEASE_EXPIRED'", measurement)
        self.assertIn("? 900_000", measurement)
        for role_marker in (
            "foundationLeaseExpiredStation",
            "foundationLeaseExpiredExecutorBefore",
            "foundationLeaseExpiredCleanup",
            "foundationLeaseExpiredReplay",
            "agent-client-capability-lease",
        ):
            with self.subTest(role_marker=role_marker):
                self.assertIn(role_marker, self.source)
        self.assertIn("Self::LeasePause", supervisor)
        self.assertIn("Self::LeaseExpired", supervisor)
        self.assertIn("Duration::from_secs(6 * 60)", supervisor)
        self.assertIn(
            "source_expires_at_ms: Some(source_expires_at_ms)",
            supervisor,
        )
        self.assertIn('"leasePause" => Some(', runtime_evidence)
        self.assertIn('"leaseExpired" => Some(', runtime_evidence)
        self.assertIn("AGENT_CLIENT_LEASE_EXPIRED_ERROR_TYPE", desktop_api)
        self.assertIn("label: 'agent.recovery.reconcile'", desktop_api)
        self.assertIn("message.resolution!.type === 'reconcile'", assistant_message)
        self.assertIn("reconcileClientLease: async (", chat_store)
        self.assertNotIn("mock", scenario.lower())

    def test_harness_drives_as_f05_through_production_boundaries(self) -> None:
        scenario_start = self.source.index(
            "async function runFoundationF05Scenario",
        )
        scenario_end = self.source.index(
            "async function runFoundationAttachmentRejectedScenario",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("cell === 'AS-F05'", self.source)
        self.assertIn("runFoundationF05Scenario", self.source)
        self.assertIn("withFoundationCapabilitiesDisabled(", scenario)
        self.assertNotIn("foundationToolFixture(", scenario)
        self.assertNotIn("updateFoundationToolPolicy(", scenario)
        self.assertIn("api.ossUploadAgentAttachmentBytes", self.source)
        self.assertIn("api.ossResolveUrl", self.source)
        self.assertIn("api.ossDeleteAgentAttachment", self.source)
        self.assertIn("fetch(resolved.url, { cache: 'no-store' })", self.source)
        self.assertIn("attachment = { ...png }", self.source)
        self.assertIn(
            "evidenceField(record, 'objectRef', 'object_ref')",
            self.source,
        )
        self.assertNotIn(
            "authorization_scope: `conversation:${rejectedConversation.conversation_id}`",
            self.source,
        )
        self.assertIn("startObservedFoundationTurn", self.source)
        self.assertIn("foundationDiagnosticReplay", self.source)
        self.assertIn("historyAttachment.click()", self.source)
        self.assertIn("receiverInteraction: historyAction", self.source)
        self.assertIn("openedUrlHash", self.source)
        self.assertNotIn("mockFoundationAttachment", self.source)
        gateway = DESKTOP_HTTP_GATEWAY.read_text(encoding="utf-8")
        self.assertIn('"oss_upload_agent_attachment_bytes"', gateway)
        self.assertIn('"oss_resolve_url"', gateway)
        self.assertIn('"oss_delete_file"', gateway)

    def test_attachment_rejection_precedes_generic_rust_error_code(self) -> None:
        error_code_start = self.source.index(
            "function observedErrorCode(error: unknown): string",
        )
        error_code_end = self.source.index(
            "function isFoundationResourceNotFound",
            error_code_start,
        )
        error_code = self.source[error_code_start:error_code_end]

        attachment_rejection = error_code.index(
            "message.includes('agent.errors.attachmentRejected')",
        )
        generic_structured_code = error_code.index(
            "const structuredCode = (error as { code?: string }).code",
        )
        self.assertLess(attachment_rejection, generic_structured_code)

    def test_duplicate_conflict_precedes_generic_version_conflict(self) -> None:
        error_code_start = self.source.index(
            "function observedErrorCode(error: unknown): string",
        )
        error_code_end = self.source.index(
            "function isFoundationResourceNotFound",
            error_code_start,
        )
        error_code = self.source[error_code_start:error_code_end]

        duplicate_conflict = error_code.index(
            "serializedDetails.includes('ADMISSION_DUPLICATE_CONFLICT')",
        )
        generic_conflict = error_code.index(
            "(error as { code?: string }).code === 'CONFLICT'",
        )
        self.assertLess(duplicate_conflict, generic_conflict)

    def test_agent_file_picker_uses_the_portable_attachment_mime_contract(self) -> None:
        chat_input = DESKTOP_CHAT_INPUT.read_text(encoding="utf-8")
        self.assertIn("AGENT_ATTACHMENT_ACCEPT", chat_input)
        self.assertIn("accept={AGENT_ATTACHMENT_ACCEPT}", chat_input)
        self.assertNotIn('accept="image/*"', chat_input)

    def test_attachment_rejection_uses_real_composer_and_remove_action(self) -> None:
        agent_turn = DESKTOP_AGENT_TURN.read_text(encoding="utf-8")
        scenario_start = self.source.index(
            "async function runFoundationAttachmentRejectedScenario"
        )
        scenario_end = self.source.index(
            "async function runFoundationF06Prepare",
            scenario_start,
        )
        scenario = self.source[scenario_start:scenario_end]

        self.assertIn("[data-pt-agent-attachment-input]", scenario)
        self.assertIn("new File(", scenario)
        self.assertIn("[Uint8Array.from(FOUNDATION_PDF_BYTES)]", scenario)
        self.assertNotIn("not a valid PDF payload", scenario)
        self.assertIn("[data-pt-agent-composer-send]", scenario)
        tombstone = scenario.index("await api.ossDeleteAgentAttachment(objectRef)")
        send = scenario.index("[data-pt-agent-composer-send]")
        self.assertLess(tombstone, send)
        self.assertIn("objectPathHash", self.source)
        self.assertNotIn("keyHash", self.source)
        self.assertIn("CONTEXT_ATTACHMENT_REJECTED", scenario)
        self.assertIn(
            "[data-pt-agent-composer-attachment-status=\"rejected\"]",
            scenario,
        )
        self.assertIn(
            "[data-pt-agent-composer-attachment-remove]",
            scenario,
        )
        self.assertIn("removeAction.click()", scenario)
        self.assertLess(
            scenario.index("const errorVisible ="),
            scenario.index("removeAction.click()"),
        )
        self.assertIn("errorVisible,", scenario)
        self.assertIn("errorText: errorTextValue", scenario)
        self.assertIn("expectedErrorText,", scenario)
        self.assertIn("foundationExecutionSnapshot(", scenario)
        self.assertIn("foundationConversationReadback(", scenario)
        self.assertIn(
            "foundationAttachmentDeletionReadback(objectRef)",
            scenario,
        )
        self.assertIn("api.ossListMyFiles({", self.source)
        self.assertIn("file?.deleted_at?.trim()", self.source)
        self.assertNotIn("foundationResolvedBytes(objectRef)", scenario)
        self.assertIn(
            "eventId: await sha256Hex(stableJson(rejectionIdentity))",
            scenario,
        )
        self.assertNotIn("baselineRuntimeEvent", scenario)
        self.assertIn("station_stream_error_payload", agent_turn)
        self.assertIn('get("error_type")', agent_turn)
        self.assertNotIn("mock", scenario.lower())

    def test_as_f04_budget_uses_the_shared_native_bff_stream(self) -> None:
        desktop_api = DESKTOP_API.read_text(encoding="utf-8")
        contracts = DESKTOP_CONTRACTS.read_text(encoding="utf-8")
        agent_turn = DESKTOP_AGENT_TURN.read_text(encoding="utf-8")

        self.assertIn(
            "requested_budget?: AgentRuntimeBudgetInput",
            desktop_api,
        )
        self.assertIn(
            "await api.startAgentTurnStream({ ...input, stream_id: streamId })",
            desktop_api,
        )
        self.assertIn(
            "'agent_execute_turn_stream',\n      input,",
            desktop_api,
        )
        stream = desktop_api[
            desktop_api.index("export function streamAgentTurn("):
            desktop_api.index("export function streamAgentTurnReplay(")
        ]
        self.assertNotIn("fetch(", stream)
        self.assertIn(
            "pub requested_budget: Option<AgentRuntimeBudgetInput>",
            contracts,
        )
        self.assertIn(
            'body["requested_budget"] = json!(requested_budget)',
            agent_turn,
        )
        self.assertIn(
            "max_tool_calls: FOUNDATION_LOOP_MAX_TOOL_CALLS",
            self.source,
        )

    def test_cancel_turn_preserves_station_terminal_status(self) -> None:
        agent_turn = DESKTOP_AGENT_TURN.read_text(encoding="utf-8")

        self.assertIn(
            'Ok(result) => success_payload("agent_cancel_turn", result)',
            agent_turn,
        )
        self.assertNotIn(
            'json!({ "turn_id": turn_id, "status": "cancelling" })',
            agent_turn,
        )
        self.assertIn("FOUNDATION_LOOP_MAX_TOOL_CALLS = 2", self.source)
        self.assertIn("max_tool_calls_exhausted", self.source)

    def test_as_f06_uses_observed_identity_actions_and_durable_deltas(self) -> None:
        self.assertIn("authenticatedFoundationActorPtid", self.source)
        self.assertIn(
            "error.message), sourcePtid);",
            self.source,
        )
        self.assertIn("foundationDurableMutationSnapshot", self.source)
        self.assertIn("retryTurnRecovery(handoff.conversationId)", self.source)
        self.assertIn("reloadTurnSnapshot(handoff.conversationId)", self.source)
        self.assertIn(
            "AS_F06_ACTIVE_RECOVERY_FAILURE_NOT_OBSERVED",
            self.source,
        )
        self.assertNotIn("durableReloadReached: true", self.source)
        self.assertNotIn("duplicateDelta: 0", self.source)
        self.assertNotIn("`${handoff.turnId}-missing`", self.source)

    def test_harness_reuses_identity_runtime(self) -> None:
        self.assertIn("identityRuntime", self.source)
        self.assertIn("loginWithPassword", self.source)

    def test_harness_does_not_contain_secrets(self) -> None:
        self.assertNotIn("password =", self.source.replace("password }", ""))


class AgentCapabilitySessionStaticTest(unittest.TestCase):
    def test_desktop_launcher_is_native_only(self) -> None:
        self.assertIn(
            "ensure_desktop_rust_ready",
            DESKTOP_APP_SCRIPT.read_text(encoding="utf-8"),
        )

    def test_capability_supervisor_is_native_only(self) -> None:
        source = CAPABILITY_SUPERVISOR.read_text(encoding="utf-8")
        self.assertIn("ClientSurface::Desktop", source)
        self.assertIn("if surface == ClientSurface::Desktop", source)

    def test_capability_runtime_has_no_secondary_session_lifecycle(self) -> None:
        runtime = AGENT_CAPABILITY_RUNTIME.read_text(encoding="utf-8")
        self.assertNotIn("SecondaryCapabilitySession", runtime)
        self.assertNotIn("secondaryCapabilitySession", runtime)
        self.assertIn("CLIENT_PLATFORM_DESKTOP", runtime)

    def test_gateway_exposes_native_runtime_evidence_commands(self) -> None:
        gateway = DESKTOP_HTTP_GATEWAY.read_text(encoding="utf-8")
        for command in (
            "agent_submit_feedback",
            "agent_list_turn_feedback",
            "agent_capability_sessions",
            "agent_client_executor_supervisor_start",
            "agent_client_executor_supervisor_stop",
            "agent_runtime_activity_station",
            "agent_runtime_activity_local",
            "agent_capability_session_snapshot",
        ):
            with self.subTest(command=command):
                self.assertIn(f'"{command}" =>', gateway)
        self.assertNotIn("secondary_capability_session", gateway)
        self.assertIn(
            "app_runtime_evidence::set_client_executor_supervisor_available",
            gateway,
        )
        self.assertIn(
            "app_runtime_evidence::capability_session_snapshot",
            gateway,
        )
        self.assertIn(
            "app_runtime_evidence::capability_negative_control",
            gateway,
        )
        self.assertIn("app_agent_growth::agent_submit_feedback", gateway)
        self.assertIn("app_agent_growth::agent_list_turn_feedback", gateway)

    def test_native_gateway_isolates_long_lived_agent_stream_workers(self) -> None:
        gateway = DESKTOP_HTTP_GATEWAY.read_text(encoding="utf-8")

        self.assertIn("const COMMAND_POOL_SIZE: usize = 8;", gateway)
        self.assertIn("const AGENT_STREAM_POOL_SIZE: usize = 8;", gateway)
        self.assertIn(
            "let command_pool = threadpool::ThreadPool::new(COMMAND_POOL_SIZE);",
            gateway,
        )
        self.assertIn(
            "threadpool::ThreadPool::new(AGENT_STREAM_POOL_SIZE);",
            gateway,
        )
        self.assertIn(
            'matches!(url, "/agent/turn/stream" | "/agent/turn/events")',
            gateway,
        )
        self.assertIn(
            "GatewayWorkerLane::Command => &command_pool",
            gateway,
        )
        self.assertIn(
            "GatewayWorkerLane::AgentStream => &agent_stream_pool",
            gateway,
        )

    def test_desktop_boot_ready_reaches_managed_runtime_log(self) -> None:
        desktop_index = DESKTOP_INDEX.read_text(encoding="utf-8")

        self.assertIn("window.__TAURI_INTERNALS__", desktop_index)
        self.assertIn("invoke('frontend_log'", desktop_index)
        self.assertIn(
            "React app mounted — dismissing boot fallback",
            desktop_index,
        )

    def test_executor_supervisor_control_is_acceptance_gated(self) -> None:
        runtime_evidence = DESKTOP_RUNTIME_EVIDENCE.read_text(encoding="utf-8")
        desktop_main = DESKTOP_MAIN.read_text(encoding="utf-8")

        self.assertIn('feature = "acceptance-webdriver"', runtime_evidence)
        self.assertIn("PT_AGENT_GFE1_EXECUTOR_CONTROL", runtime_evidence)
        self.assertIn(
            "set_client_executor_supervisor_available",
            runtime_evidence,
        )
        self.assertIn(
            "runtime_evidence::agent_client_executor_supervisor_start",
            desktop_main,
        )
        self.assertIn(
            "runtime_evidence::agent_client_executor_supervisor_stop",
            desktop_main,
        )

    def test_native_feedback_commands_are_registered(self) -> None:
        desktop_main = DESKTOP_MAIN.read_text(encoding="utf-8")

        self.assertIn("agent_growth::agent_submit_feedback", desktop_main)
        self.assertIn("agent_growth::agent_list_turn_feedback", desktop_main)

    def test_harness_compares_local_and_station_session_authorities(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        self.assertIn("getAgentCapabilitySessionSnapshot", source)
        self.assertIn("listAgentCapabilitySessions", source)
        self.assertIn("capability_session_id_hash", source)
        self.assertIn("selectedLocalSession", source)
        self.assertIn("selectedStationSession", source)
        self.assertIn("waitForCapabilitySessionEvidence", source)

    def test_foundation_f04_resolves_matched_session_before_each_turn(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        start = source.index("async function runFoundationF04Scenario")
        end = source.index(
            "async function runFoundationApprovalDeniedScenario",
            start,
        )
        scenario = source[start:end]
        run_case_start = scenario.index("const runCase")
        loop_start = scenario.index("const loop = await runFoundationToolLoopBudget")
        run_case = scenario[run_case_start:loop_start]
        helper_start = source.index(
            "async function runFoundationToolLoopBudget"
        )
        helper_end = source.index(
            "async function runFoundationF04Scenario",
            helper_start,
        )
        loop_helper = source[helper_start:helper_end]

        self.assertLess(
            run_case.index(
                "const capabilitySession = await retryFoundationTransientFetch("
            ),
            run_case.index("const turn = await startFoundationToolTurn"),
        )
        self.assertIn("resolveFoundationToolTurnSession,", run_case)
        self.assertIn(
            "capabilitySessionId: capabilitySession.capabilitySessionId",
            run_case,
        )
        self.assertIn("turn.observed.controller.abort();", run_case)
        self.assertIn(
            "await turn.observed.controller.disconnectTransport();",
            run_case,
        )
        for label in ("'auto'", "'manual'", "'deny'", "'expiry'"):
            self.assertIn(label, scenario)
        self.assertIn(
            "reportFoundationF04ExpirySettlementDebug(",
            run_case,
        )
        self.assertIn("'settlement-timeout'", run_case)
        self.assertIn("toolFactCount: facts.length", run_case)
        self.assertIn("toolStatuses: facts.map", run_case)
        self.assertIn("replayTerminal: diagnosticReplayTerminal(replay)", run_case)
        self.assertLess(
            loop_helper.index(
                "const capabilitySession = await retryFoundationTransientFetch("
            ),
            loop_helper.index("const turn = await startFoundationToolTurn"),
        )
        self.assertIn("resolveFoundationToolTurnSession,", loop_helper)
        self.assertIn(
            "capabilitySessionId: capabilitySession.capabilitySessionId",
            loop_helper,
        )
        self.assertIn("turnController?.abort();", loop_helper)
        self.assertEqual(
            scenario.count("resolveFoundationToolTurnSession,"),
            1,
        )
        self.assertNotIn("input.capabilitySessionId", scenario)
        self.assertNotIn("input.capabilitySessionId", loop_helper)
        self.assertIn("caseFact.capabilitySession = {", scenario)
        self.assertIn("...capabilitySession.facts", scenario)
        self.assertIn("...capabilitySession.facts", loop_helper)
        self.assertIn("turnId: turn.turnId", scenario)
        self.assertIn("turnId,", loop_helper)

        resolver_start = source.index(
            "async function resolveFoundationToolTurnSession"
        )
        resolver_end = source.index(
            "async function refreshGovernedToolCapabilitySession",
            resolver_start,
        )
        resolver = source[resolver_start:resolver_end]
        self.assertIn(
            "const capabilitySessions = await capabilitySessionEvidence()",
            resolver,
        )
        self.assertEqual(resolver.count("capabilitySessionEvidence()"), 1)
        self.assertNotIn("waitForCapabilitySessionEvidence", resolver)
        resolver_facts = resolver[resolver.index("facts: {"):]
        for hashed_identity in (
            "sessionIdHash: localSession.capability_session_id_hash",
            "actorIdHash: localSession.actor_id_hash",
            "deviceIdHash: localSession.device_id_hash",
        ):
            self.assertEqual(resolver_facts.count(hashed_identity), 1)
        for hashed_identity_key in (
            "sessionIdHash:",
            "actorIdHash:",
            "deviceIdHash:",
        ):
            self.assertEqual(resolver_facts.count(hashed_identity_key), 1)
        self.assertNotIn("sessionId:", resolver_facts)
        self.assertNotIn("capabilitySessionId:", resolver_facts)
        self.assertNotIn("actorId:", resolver_facts)
        self.assertNotIn("deviceId:", resolver_facts)
        self.assertNotIn("stationSession.session_id", resolver_facts)
        self.assertNotIn("stationSession.ptid", resolver_facts)
        self.assertNotIn("stationSession.device_id", resolver_facts)

        direct_probe_start = source.index("async foundationDirectProbe")
        direct_probe_end = source.index(
            "async foundationNonAdvertisementProbe",
            direct_probe_start,
        )
        direct_probe = source[direct_probe_start:direct_probe_end]
        self.assertIn(
            "let capabilitySessions = await waitForCapabilitySessionEvidence()",
            direct_probe,
        )
        self.assertEqual(
            direct_probe.count(
                "let capabilitySessions = await waitForCapabilitySessionEvidence()"
            ),
            1,
        )
        self.assertEqual(
            direct_probe.count(
                "\n      capabilitySessions = await waitForCapabilitySessionEvidence()"
            ),
            1,
        )
        self.assertLess(
            direct_probe.rindex(
                "capabilitySessions = await waitForCapabilitySessionEvidence()"
            ),
            direct_probe.index("const [profile, readiness, conversations]"),
        )

    def test_foundation_f04_approval_wait_fails_on_terminal_event(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        terminal_start = source.index("function firstToolApprovalOutcome")
        wait_start = source.index("async function waitForToolApprovalEvent")
        wait_end = source.index(
            "async function resolveFoundationToolTurnSession",
            wait_start,
        )
        outcome_helper = source[terminal_start:wait_start]
        approval_wait = source[wait_start:wait_end]

        self.assertEqual(outcome_helper.count("observed.events.find"), 1)
        self.assertIn(
            "candidate.event === 'tool_approval_required'",
            outcome_helper,
        )
        self.assertIn("['error', 'cancelled', 'done']", outcome_helper)
        self.assertNotIn(".find(", approval_wait)
        self.assertNotIn("toolApprovalEvent", approval_wait)
        self.assertNotIn("toolApprovalTerminalEvent", approval_wait)
        self.assertIn(
            "const outcome = firstToolApprovalOutcome(turn.observed)",
            approval_wait,
        )
        self.assertLess(
            approval_wait.index("outcome?.event === 'tool_approval_required'"),
            approval_wait.index("if (outcome)"),
        )
        self.assertIn(
            "agent.acceptance.foundationToolApprovalTerminated",
            approval_wait,
        )
        self.assertIn(
            "const terminalStage = String(outcome.data.stage ?? outcome.event)",
            approval_wait,
        )
        self.assertIn("stage=${terminalStage}", approval_wait)
        self.assertIn(
            "error=${error === null ? 'none' : stableJson(error)}",
            approval_wait,
        )
        self.assertLess(
            approval_wait.index("if (outcome)"),
            approval_wait.index("setTimeout(resolve, 50)"),
        )

    def test_queue_probe_requires_explicit_expected_capacity(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        self.assertIn("expectedQueueSize", source)
        self.assertIn("queueCapacitySnapshotMismatch", source)
        self.assertIn("receiverDomAtCapacity", source)

    def test_group_one_queue_probe_holds_active_turn_before_capacity_observation(
        self,
    ) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        start = source.index("if (cell === 'AS-F02')")
        end = source.index("if (cell === 'AS-F03')", start)
        scenario = source[start:end]

        ready_fixture = scenario.index(
            "await prepareFoundationReadyCapabilityFixture(",
        )
        queue_baseline = scenario.index(
            "const queueBeforeAdmissions = await api.listAgentTurnQueue(",
        )
        active_start = scenario.index(
            "const active = startObservedFoundationTurn({",
        )
        active_admission = scenario.index(
            "const activeAdmissionDeadline = Date.now() + 10_000;",
        )
        duplicate_start = scenario.index(
            "const duplicate = startObservedFoundationTurn({",
        )
        queue_start = scenario.index(
            "const queuedTurns = Array.from({ length: 8 }",
        )
        duplicate_first_event = scenario.index(
            "const duplicateFirstEvent = await duplicate.firstEvent;",
        )
        approval_wait = scenario.index(
            "await waitForToolApprovalEvent({",
        )
        capacity_snapshot = scenario.index(
            "const queueSnapshotStartedAt = performance.now();",
        )
        overflow_start = scenario.index(
            "const overflow = startObservedFoundationTurn({",
        )
        parallel_cancellation = scenario.index(
            "[cancellation, activeCancellation] = await Promise.all([",
        )
        single_queue_cancellation = scenario.index(
            "cancelFoundationQueuedTurns(\n"
            "              conversation.conversation_id,\n"
            "              1,",
            parallel_cancellation,
        )
        active_cancellation = scenario.index(
            "api.cancelAgentTurn(activeTurnId),",
            parallel_cancellation,
        )
        remaining_queue_cleanup = scenario.index(
            "await cancelFoundationQueuedTurns(conversation.conversation_id);",
            active_cancellation,
        )
        stream_completion = scenario.index(
            "firstActiveEvent,\n          activeResult,",
        )
        post_stream_queue_cleanup = scenario.index(
            "await cancelFoundationQueuedTurns(conversation.conversation_id);",
            stream_completion,
        )
        residual_turn_settlement = scenario.index(
            "const residualTurnIds = Array.from(new Set(",
            post_stream_queue_cleanup,
        )
        residual_terminal_readback = scenario.index(
            "await waitForFoundationDiagnosticReplay(",
            residual_turn_settlement,
        )
        later_conversation_readback = scenario.index(
            "const afterQueue = await api.getAgentConversation(",
            residual_turn_settlement,
        )
        fixture_restore = scenario.index(
            "await restorePersistedFoundationCapabilityFixture();",
            later_conversation_readback,
        )

        self.assertLess(ready_fixture, queue_baseline)
        self.assertLess(queue_baseline, active_start)
        self.assertLess(active_start, active_admission)
        self.assertLess(active_admission, duplicate_start)
        self.assertLess(duplicate_start, queue_start)
        self.assertLess(queue_start, duplicate_first_event)
        self.assertLess(duplicate_first_event, approval_wait)
        self.assertLess(approval_wait, capacity_snapshot)
        self.assertLess(capacity_snapshot, overflow_start)
        self.assertLess(overflow_start, parallel_cancellation)
        self.assertLess(parallel_cancellation, single_queue_cancellation)
        self.assertLess(parallel_cancellation, active_cancellation)
        self.assertLess(active_cancellation, remaining_queue_cleanup)
        self.assertLess(remaining_queue_cleanup, stream_completion)
        self.assertLess(stream_completion, post_stream_queue_cleanup)
        self.assertLess(post_stream_queue_cleanup, residual_turn_settlement)
        self.assertLess(residual_turn_settlement, residual_terminal_readback)
        self.assertLess(residual_terminal_readback, later_conversation_readback)
        self.assertLess(later_conversation_readback, fixture_restore)
        self.assertIn("diagnosticReplayTerminal", scenario)
        self.assertIn(
            "['cancelled', 'completed', 'failed', 'interrupted']",
            scenario,
        )
        self.assertNotIn(
            "const duplicateResult = await duplicate.result;",
            scenario,
        )
        self.assertIn(
            "thinkingMode: 'disabled'",
            scenario[active_start:active_admission],
        )
        self.assertIn(
            "thinkingMode: 'disabled'",
            scenario[duplicate_start:queue_start],
        )
        self.assertIn(
            "thinkingMode: 'disabled'",
            scenario[queue_start:duplicate_first_event],
        )

    def test_group_one_queue_probe_requires_completed_active_turn(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        self.assertIn("const queuedTurns = Array.from({ length: 8 }", source)
        self.assertIn("queuedTurns.map((queued) => queued.result)", source)
        self.assertIn("api.cancelAgentTurn(activeTurnId),", source)
        self.assertIn("event.event === 'cancelled'", source)
        self.assertIn("preparedTurnId = activeTurnId", source)

    def test_group_one_progressive_cancel_starts_in_text_callback(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        start = source.index("if (cell === 'AS-F03')")
        end = source.index("if (cell === 'AS-F04')", start)
        scenario = source[start:end]

        self.assertIn("onEvent: (event, events)", scenario)
        self.assertIn("event.event !== 'text'", scenario)
        self.assertIn("api.cancelAgentTurn(turnId)", scenario)
        self.assertIn("resolveCancellation({ turnId, result })", scenario)
        self.assertIn("const maxCancellationAttempts = 2", scenario)
        self.assertIn("max_output_tokens: 4096", scenario)
        self.assertIn("timeoutMs: 90_000", scenario)
        self.assertIn("cancellationStatus === 'completed'", scenario)
        self.assertIn(
            "'agent.acceptance.foundationCancellationWindowUnavailable'",
            scenario,
        )
        self.assertLess(
            scenario.index(
                "await deleteFoundationConversation(conversation.conversation_id)",
            ),
            scenario.index("'cancel-window-retry'"),
        )
        self.assertIn("toLowerCase() !== 'cancelled'", scenario)
        self.assertIn("terminalEvent?.eventType !== 'cancelled'", scenario)
        self.assertIn("!replay.deliveryOnly", source)
        self.assertIn("replay.streamGeneration !== controller.streamGeneration", source)
        self.assertNotIn("setTimeout(resolve, 50)", scenario)
        self.assertNotIn("disconnectTransport()", scenario)

    def test_as_f06_requires_text_only_for_the_text_prefix_boundary(self) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        start = source.index("const textEvents = durableEvents.filter")
        end = source.index("const chatBefore =", start)
        prefix_boundary = source[start:end]

        self.assertIn("Number(candidate.data.seq ?? 0) <= acknowledgedCursor", prefix_boundary)
        self.assertIn("textEvents.length === 0", prefix_boundary)
        self.assertIn("faultBoundaryMode === 'text-prefix'", prefix_boundary)
        self.assertIn("'prefix-not-acknowledged'", prefix_boundary)
        self.assertLess(
            prefix_boundary.index("textEvents.length === 0"),
            prefix_boundary.index("if (!prefix)"),
        )

    def test_agent_chat_runtime_bootstraps_before_authenticated_turns(self) -> None:
        app_runtime = DESKTOP_APP_RUNTIME.read_text(encoding="utf-8")
        runtime_hook = DESKTOP_APP_RUNTIME_HOOK.read_text(encoding="utf-8")
        app = DESKTOP_APP.read_text(encoding="utf-8")
        harness = HARNESS.read_text(encoding="utf-8")

        self.assertIn("CRITICAL_SESSION_RUNTIME_IDS", app_runtime)
        self.assertIn("chatRuntime.id", app_runtime)
        self.assertIn("await bootstrapRuntime(runtimeId, actorId)", app_runtime)
        self.assertIn("criticalInstallInFlight?.actorId === actorId", app_runtime)
        self.assertIn(
            "await installAuthenticatedCriticalRuntimes(user.actorPtid)",
            harness,
        )
        navigate_start = harness.index("async navigateToAgent()")
        navigate_end = harness.index(
            "async reconcileChatSuiteModelProjection()",
            navigate_start,
        )
        navigate = harness[navigate_start:navigate_end]
        self.assertNotIn("installIdleRuntimes(", navigate)
        self.assertNotIn("bootstrapRuntime(", navigate)
        idle_wait_start = harness.index(
            "async waitForIdleSessionRuntimes()",
            navigate_start,
        )
        idle_wait_end = harness.index(
            "async getSessionPersistenceState()",
            idle_wait_start,
        )
        idle_wait = harness[idle_wait_start:idle_wait_end]
        self.assertIn(
            "getIdleRuntimeInstallStatus(actorId) === 'ready'",
            idle_wait,
        )
        self.assertNotIn("installIdleRuntimes(", idle_wait)
        self.assertNotIn("bootstrapRuntime(", idle_wait)
        login_start = harness.index("async loginWithPassword(")
        login_end = harness.index("async logout()", login_start)
        login = harness[login_start:login_end]
        self.assertNotIn("installDeferredAppRuntimeProjections(", login)
        self.assertIn("tearDownSessionRuntimes()", runtime_hook)
        self.assertIn(
            "installIdleRuntimes(actorPtid, CRITICAL_SESSION_RUNTIME_IDS)",
            runtime_hook,
        )
        self.assertIn(
            "lifecycle.state === 'ready' && !criticalRuntimeReady",
            app,
        )

    def test_authenticated_critical_runtime_has_no_debug_network_dependency(
        self,
    ) -> None:
        app_runtime = DESKTOP_APP_RUNTIME.read_text(encoding="utf-8")
        start = app_runtime.index(
            "export async function installAuthenticatedCriticalRuntimes("
        )
        end = app_runtime.index("export function teardownAppRuntime()", start)
        critical_runtime = app_runtime[start:end]

        self.assertNotIn("fetch(", critical_runtime)
        self.assertNotIn("#region debug-point", critical_runtime)

    def test_group_one_controller_uses_manifest_bound_client_modes(self) -> None:
        source = FOUNDATION_RUNTIME_CLIENT.read_text(encoding="utf-8")
        self.assertIn('spec.runtime != "native-tauri"', source)
        self.assertIn('return "desktop"', source)
        self.assertIn("call_async_harness", source)
        self.assertIn("harness_ready", source)
        self.assertIn("os.killpg", source)
        self.assertIn("portsReleased", source)


class AgentSelectorsBoundInProductSource(unittest.TestCase):
    def test_composer_selector_bound(self) -> None:
        source = (ROOT / "apps/desktop/src/components/ChatInput.tsx").read_text(encoding="utf-8")
        controls = (
            ROOT / "apps/desktop/src/components/composer/SendControl.tsx"
        ).read_text(encoding="utf-8")
        # ChatInput owns the model picker and delegates send/stop to the single
        # SendControl owner shared by every composer surface.
        self.assertIn("data-pt-agent-composer", source)
        self.assertIn("data-pt-agent-model-picker", source)
        self.assertIn("data-pt-agent-model-provider={model.provider_id}", source)
        self.assertIn("data-pt-agent-model-id={model.id}", source)
        self.assertIn("SendControl", source)
        self.assertIn("data-pt-agent-composer-send", controls)
        self.assertIn("data-pt-agent-stop", controls)

    def test_message_selectors_bound(self) -> None:
        assistant = (ROOT / "apps/desktop/src/components/messages/AssistantMessage.tsx").read_text(encoding="utf-8")
        self.assertIn("data-pt-agent-message=\"assistant\"", assistant)

        user = (ROOT / "apps/desktop/src/components/messages/UserMessage.tsx").read_text(encoding="utf-8")
        self.assertIn("data-pt-agent-message=\"user\"", user)

    def test_tool_approval_selectors_bound(self) -> None:
        source = (ROOT / "apps/desktop/src/components/messages/ToolCallCard.tsx").read_text(encoding="utf-8")
        assistant = (
            ROOT / "apps/desktop/src/components/messages/AssistantMessage.tsx"
        ).read_text(encoding="utf-8")
        detail = (
            ROOT / "apps/desktop/src/components/portal/views/ToolDetailView.tsx"
        ).read_text(encoding="utf-8")
        chat_store = (
            ROOT / "apps/desktop/src/store/chat.ts"
        ).read_text(encoding="utf-8")
        self.assertIn("submitAgentToolDecision", source)
        self.assertIn("approval_required", source)
        self.assertIn("chat.message.toolCall.approve", source)
        self.assertIn("toolRuntime.getSnapshot", source)
        self.assertIn("const [expanded, setExpanded] = useState(includesWorkspaceTool || failedIds.length > 0)", source)
        self.assertIn("toolCall.name === 'local_file_write'", source)
        self.assertIn("toolCall.name === 'local_file_edit'", source)
        self.assertIn("toolCall.name === 'local_shell_exec'", source)
        self.assertIn(
            "expanded || actionableToolState || pendingCount > 0",
            source,
        )
        approve_decision = source.index("submitAgentToolDecision(tool.id, true)")
        recovery_selector = source.index(
            'data-pt-agent-tool-recovery="continue-without-tool"'
        )
        deny_decision = source.index("continueAgentWithoutTool(tool.id)")
        self.assertLess(approve_decision, recovery_selector)
        self.assertLess(recovery_selector, deny_decision)
        runtime = (ROOT / "apps/desktop/src/runtimes/toolRuntime.ts").read_text(encoding="utf-8")
        self.assertIn(
            "toolRuntime.submitDecision(toolCallId, false, undefined, true)",
            runtime,
        )
        self.assertIn("continueAgentWithoutTool,", source)
        request_again = source.index(
            'data-pt-agent-tool-recovery="request-again"'
        )
        self.assertIn("void onRequestAgain()", source[request_again:])
        self.assertNotIn(
            "submitAgentToolDecision(tool.id",
            source[request_again:],
        )
        self.assertIn("onRequestAgain={handleRetry}", assistant)
        self.assertIn("pendingMessageRetries.get(retryKey)", chat_store)
        self.assertIn("pendingMessageRetries.set(retryKey, request)", chat_store)
        self.assertIn("pendingMessageRetries.delete(retryKey)", chat_store)
        self.assertIn("resolveToolCallProjection(toolCall, projection)", detail)
        self.assertIn(
            "t(`chat.message.toolCall.status.${projected.status}`)",
            detail,
        )
        for locale_key in (
            "chat.message.toolCall.server",
            "chat.message.toolCall.arguments",
            "chat.message.toolCall.result",
            "chat.message.toolCall.approval",
            "chat.message.toolCall.progress",
        ):
            with self.subTest(locale_key=locale_key):
                self.assertIn(locale_key, detail)
        for literal in (
            'label="Server"',
            'label="Arguments"',
            'label="Result"',
            "Approved by",
            'label="Progress"',
        ):
            with self.subTest(literal=literal):
                self.assertNotIn(literal, detail)

    def test_approval_denied_requeries_tool_call_after_reconciliation(
        self,
    ) -> None:
        source = HARNESS.read_text(encoding="utf-8")
        scenario_start = source.index(
            "async function runFoundationApprovalDeniedScenario"
        )
        scenario_end = source.index(
            "async function runFoundationApprovalExpiredScenario",
            scenario_start,
        )
        scenario = source[scenario_start:scenario_end]
        error_wait_start = scenario.index(
            "'approval-denied error surface'"
        )
        post_decision = scenario[
            scenario.rfind("await waitFor(", 0, error_wait_start):
        ]

        self.assertIn("const findToolCallElement = () => Array.from(", scenario)
        self.assertIn(
            "() => Boolean(findToolCallElement()?.querySelector(",
            post_decision,
        )
        self.assertIn(
            "const errorElement = findToolCallElement()?.querySelector",
            post_decision,
        )
        self.assertNotIn(
            "() => Boolean(toolCallElement.querySelector(",
            post_decision,
        )

if __name__ == "__main__":
    unittest.main()
