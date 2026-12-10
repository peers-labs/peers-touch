from pathlib import Path
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.core import EphemeralCapabilityBlocked, ProvisioningError
from tooling.acceptance.provisioners.mobile_social_identity import (
    MobileSocialIdentityHandler,
)
from tooling.acceptance.provisioners.mobile_simulator import (
    MobileDirectSimulatorProvisioner,
    MobileSocialIOSSimulatorProvisioner,
    MobileSimulatorRuntimeManifest,
)
from tooling.acceptance.provisioners.mobile_search import MobileSearchSimulatorProvisioner


class MobileSocialIdentityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.session = Mock()
        self.session.device.identifier = "owned-simulator"
        self.session.transport.request.return_value = [
            {"id": "owned-session", "capabilities": {"udid": "owned-simulator"}}
        ]
        self.session.call_action.return_value = {"prepared": True}
        self.handler = MobileSocialIdentityHandler(
            session_factory=lambda _: self.session,
            station_url="https://station.example",
            station_peer_id="station-peer",
        )
        self.payload = {
            "clientId": "sim-ios", "sessionId": "owned-session", "role": "alice",
        }

    def test_only_owned_simulator_receives_retained_identity(self) -> None:
        seed = bytearray([7] * 32)
        identity = SimpleNamespace(
            fixture=SimpleNamespace(root=str(Path("/protected/fixture"))),
            actor=SimpleNamespace(ptid="ptid:alice"),
        )
        with (
            patch(
                "tooling.acceptance.provisioners.mobile_social_identity."
                "resolve_existing_preset_actor_identity",
                return_value=identity,
            ),
            patch(
                "tooling.acceptance.provisioners.mobile_social_identity."
                "_read_private_seed",
                return_value=seed,
            ),
        ):
            result = self.handler.invoke(
                "prepare", self.payload,
                deadline_monotonic=time.monotonic() + 30,
                cancellation=threading.Event(),
            )
        self.assertEqual(result, {"prepared": True})
        self.assertEqual(seed, bytearray(32))
        self.assertEqual(self.session.session_id, "")
        self.assertEqual(
            self.session.call_action.call_args.args[0],
            "runtime.prepareActorIdentity",
        )
        self.assertNotIn("seedBase64", result)

    def test_foreign_simulator_is_rejected_before_reading_identity(self) -> None:
        self.session.transport.request.return_value[0]["capabilities"]["udid"] = (
            "foreign-simulator"
        )
        with (
            patch(
                "tooling.acceptance.provisioners.mobile_social_identity."
                "resolve_existing_preset_actor_identity",
            ) as resolve,
            self.assertRaises(EphemeralCapabilityBlocked),
        ):
            self.handler.invoke(
                "prepare", self.payload,
                deadline_monotonic=time.monotonic() + 30,
                cancellation=threading.Event(),
            )
        resolve.assert_not_called()

    def test_agent_android_reuses_protected_identity_and_rejects_foreign_role(self) -> None:
        handler = MobileSocialIdentityHandler(
            session_factory=lambda _: self.session,
            station_url="https://station.example",
            station_peer_id="station-peer",
            client_roles={"sim-ios": "alice", "sim-android": "bob"},
        )
        payload = {**self.payload, "clientId": "sim-android", "role": "bob"}
        identity = SimpleNamespace(
            fixture=SimpleNamespace(root="/protected/fixture"),
            actor=SimpleNamespace(ptid="ptid:bob"),
        )
        seeds = [bytearray([7] * 32), bytearray([7] * 32)]
        with (
            patch(
                "tooling.acceptance.provisioners.mobile_social_identity."
                "resolve_existing_preset_actor_identity", return_value=identity,
            ) as resolve,
            patch(
                "tooling.acceptance.provisioners.mobile_social_identity."
                "_read_private_seed", side_effect=seeds,
            ),
        ):
            for _ in range(2):
                self.assertEqual(handler.invoke(
                    "prepare", payload, deadline_monotonic=time.monotonic() + 30,
                    cancellation=threading.Event(),
                ), {"prepared": True})
            with self.assertRaises(EphemeralCapabilityBlocked):
                handler.invoke(
                    "prepare", {**payload, "role": "alice"},
                    deadline_monotonic=time.monotonic() + 30,
                    cancellation=threading.Event(),
                )
        self.assertEqual(resolve.call_count, 2)
        calls = self.session.call_action.call_args_list
        self.assertEqual(calls[0], calls[1])
        self.assertTrue(all(seed == bytearray(32) for seed in seeds))

    def test_agent_gates_require_exact_parent_identity_capability_and_roles(self) -> None:
        from tooling.acceptance.core import BlockedError

        provisioner = object.__new__(MobileSearchSimulatorProvisioner)
        manifest = Mock(spec=MobileSimulatorRuntimeManifest)
        manifest.is_ready.return_value = True
        manifest.run_id = "provisioning-run"
        provisioner._manifest = manifest
        provisioner._evidence_run = Mock(run_id="evidence-run")
        provisioner._register_retained_actor_identity = Mock()
        for gate_id in ("mobile-agent-directory-native-e2e", "mobile-agent-turns-native-e2e"):
            with patch("tooling.acceptance.provisioners.mobile_search.EphemeralGateLaunchContext") as context:
                result = provisioner.create_gate_launch_context(
                    gate_id=gate_id, evidence_run_id="evidence-run",
                    provisioning_run_id="provisioning-run",
                    required_capabilities=("mobile.social.actor-identity",),
                )
                self.assertIs(result, context.return_value)
                provisioner._register_retained_actor_identity.assert_called_with(
                    result, client_roles={"sim-ios": "alice", "sim-android": "bob"},
                )
            for capabilities, evidence_id, provisioning_id in (
                ((), "evidence-run", "provisioning-run"),
                (("mobile.social.actor-identity",), "foreign-run", "provisioning-run"),
                (("mobile.social.actor-identity",), "evidence-run", "foreign-epoch"),
            ):
                with self.assertRaises(BlockedError):
                    provisioner.create_gate_launch_context(
                        gate_id=gate_id, evidence_run_id=evidence_id,
                        provisioning_run_id=provisioning_id,
                        required_capabilities=capabilities,
                    )

    def test_closed_handler_cannot_prepare_identity(self) -> None:
        self.handler.close()
        with self.assertRaises(EphemeralCapabilityBlocked):
            self.handler.invoke(
                "prepare", self.payload,
                deadline_monotonic=time.monotonic() + 30,
                cancellation=threading.Event(),
            )

    def test_projection_preserves_framework_envelope(self) -> None:
        envelope = {
            "requestId": "request-1", "status": "OK",
            "result": {"prepared": True}, "error": None,
        }
        self.assertEqual(self.handler.project_response("prepare", envelope), envelope)
        blocked = {
            "requestId": "request-2", "status": "BLOCKED", "result": None,
            "error": {"code": "FIXTURE_MISSING"},
        }
        self.assertEqual(self.handler.project_response("prepare", blocked), blocked)

    def test_direct_gate_registers_retained_identity_with_its_parent_run(self) -> None:
        provisioner = object.__new__(MobileDirectSimulatorProvisioner)
        manifest = Mock(spec=MobileSimulatorRuntimeManifest)
        manifest.is_ready.return_value = True
        manifest.run_id = "provisioning-run"
        manifest.to_dict.return_value = {
            "services": {
                "station": {
                    "endpoint": "https://station.example",
                    "runtimeIdentity": "station-peer",
                },
            },
        }
        provisioner._manifest = manifest
        provisioner._evidence_run = Mock(run_id="evidence-run")
        with patch(
            "tooling.acceptance.provisioners.mobile_simulator."
            "EphemeralGateLaunchContext",
        ) as context:
            result = provisioner.create_gate_launch_context(
                gate_id="mobile-simulator-chat-e2e",
                evidence_run_id="evidence-run",
                provisioning_run_id="provisioning-run",
                required_capabilities=("mobile.social.actor-identity",),
            )
        self.assertIs(result, context.return_value)
        self.assertEqual(context.call_args.kwargs["request_timeout_seconds"], 180.0)
        capability, handler = result.register_capability.call_args.args
        self.assertEqual(capability, "mobile.social.actor-identity")
        self.assertIsInstance(handler, MobileSocialIdentityHandler)

    def test_direct_gate_rejects_missing_identity_and_foreign_parent_run(self) -> None:
        from tooling.acceptance.core import BlockedError

        provisioner = object.__new__(MobileDirectSimulatorProvisioner)
        provisioner._manifest = Mock(spec=MobileSimulatorRuntimeManifest)
        provisioner._manifest.is_ready.return_value = True
        provisioner._manifest.run_id = "provisioning-run"
        provisioner._evidence_run = Mock(run_id="evidence-run")
        for capabilities, run_id in (
            ((), "evidence-run"),
            (("mobile.social.actor-identity",), "foreign-run"),
        ):
            with self.subTest(capabilities=capabilities, run_id=run_id):
                with self.assertRaises(BlockedError):
                    provisioner.create_gate_launch_context(
                        gate_id="mobile-simulator-chat-e2e",
                        evidence_run_id=run_id,
                        provisioning_run_id="provisioning-run",
                        required_capabilities=capabilities,
                    )

    def test_retained_identity_parents_construct_owned_ios_session(self) -> None:
        resources = {
            "appium": {
                "serverUrl": "http://127.0.0.1:4723",
                "drivers": {"ios": {"automationName": "XCUITest"}},
            },
            "applications": {
                "ios": {
                    "artifact": "/protected/Peers.app",
                    "id": "com.peers.touch.mobile",
                    "callbackScheme": "peers-touch",
                },
            },
            "clients": {
                "sim-ios": {
                    "platform": "ios",
                    "device": "owned-simulator",
                    "deviceRole": "primary-simulator",
                    "storageRoot": "/protected/sim-ios",
                    "ports": {"wda-local": 8100, "mjpeg": 9100, "webview": 27753},
                },
            },
        }
        for provisioner_type, gate_id in (
            (MobileDirectSimulatorProvisioner, "mobile-simulator-chat-e2e"),
            (MobileSocialIOSSimulatorProvisioner, "mobile-social-ios-native"),
        ):
            with self.subTest(provisioner=provisioner_type.__name__):
                provisioner = object.__new__(provisioner_type)
                manifest = Mock(spec=MobileSimulatorRuntimeManifest)
                manifest.is_ready.return_value = True
                manifest.run_id = "provisioning-run"
                manifest.services = {
                    "station": SimpleNamespace(endpoint="https://station.example"),
                }
                manifest.to_dict.return_value = {
                    "services": {
                        "station": {
                            "endpoint": "https://station.example",
                            "runtimeIdentity": "station-peer",
                        },
                    },
                }
                provisioner._manifest = manifest
                provisioner._base_manifest = SimpleNamespace(
                    simulator_resources=resources,
                )
                provisioner._evidence_run = Mock(run_id="evidence-run")
                with patch(
                    "tooling.acceptance.provisioners.mobile_simulator."
                    "EphemeralGateLaunchContext",
                ) as context:
                    result = provisioner.create_gate_launch_context(
                        gate_id=gate_id,
                        evidence_run_id="evidence-run",
                        provisioning_run_id="provisioning-run",
                        required_capabilities=("mobile.social.actor-identity",),
                    )
                self.assertIs(result, context.return_value)
                _, handler = result.register_capability.call_args.args
                session = handler._session_factory("sim-ios")
                self.assertEqual(session.device.identifier, "owned-simulator")
                self.assertEqual(session.session_id, "")
                self.assertTrue(callable(session.ios_launch))
                self.assertTrue(callable(session.capture_native_output))

    def test_subclass_outage_gate_keeps_its_existing_capability_contract(self) -> None:
        provisioner = object.__new__(MobileDirectSimulatorProvisioner)
        provisioner.station_outage_gate_ids = frozenset({"social-content-search-mobile-native-e2e"})
        provisioner._station_outage_cleanup_registered = True
        manifest = Mock(spec=MobileSimulatorRuntimeManifest)
        manifest.is_ready.return_value = True
        manifest.run_id = "provisioning-run"
        manifest.services = {
            "station": SimpleNamespace(
                service_kind="station", workspace_digest="clean",
                deployment_environment="reviewed-target", live_commit="a" * 40,
            ),
        }
        provisioner._manifest = manifest
        provisioner._evidence_run = Mock(run_id="evidence-run")
        module = "tooling.acceptance.provisioners.mobile_simulator."
        with (
            patch(module + "EphemeralGateLaunchContext") as context,
            patch(module + "MobileStationOutageCapabilityHandler") as outage,
        ):
            result = provisioner.create_gate_launch_context(
                gate_id="social-content-search-mobile-native-e2e",
                evidence_run_id="evidence-run",
                provisioning_run_id="provisioning-run",
                required_capabilities=("mobile.station-outage",),
            )
        self.assertIs(result, context.return_value)
        result.register_capability.assert_called_once_with(
            "mobile.station-outage", outage.return_value,
        )

    def test_original_recovery_parent_qualifies_native_backup_before_arming(self) -> None:
        module = "tooling.acceptance.provisioners.mobile_simulator."
        for qualified in (False, True):
            with self.subTest(qualified=qualified):
                provisioner = object.__new__(MobileDirectSimulatorProvisioner)
                manifest = Mock(spec=MobileSimulatorRuntimeManifest)
                manifest.is_ready.return_value = True
                manifest.run_id = "provisioning-run"
                manifest.services = {
                    "station": SimpleNamespace(
                        service_kind="station", workspace_digest="clean",
                        deployment_environment="reviewed-target", live_commit="a" * 40,
                    ),
                }
                manifest.to_dict.return_value = {
                    "source": {"commit": "a" * 40, "workspaceDigest": "clean"},
                    "services": {
                        "station": {
                            "endpoint": "https://station.example",
                            "runtimeIdentity": "station-peer",
                        },
                    },
                }
                provisioner._manifest = manifest
                provisioner._base_manifest = None
                provisioner._evidence_run = Mock(
                    run_id="evidence-run",
                    source={"commit": "a" * 40, "workspaceDigest": "clean"},
                )
                provisioner._station_outage_cleanup_registered = True
                provisioner._load_overlay = Mock(
                    return_value={"harness": {"required_actions": []}},
                )
                provisioner._assert_recovery_current_source = Mock()
                provisioner.register_cleanup = Mock()
                with (
                    patch(module + "EphemeralGateLaunchContext") as context_factory,
                    patch(module + "MobileStationOutageCapabilityHandler"),
                    patch(
                        "tooling.acceptance.provisioners.mobile_recovery_native_policy."
                        "verify_recovery_wda_runtime",
                        side_effect=None if qualified else ProvisioningError(
                            "Original WDA producer is unqualified",
                        ),
                    ) as qualify,
                ):
                    context = provisioner.create_gate_launch_context(
                        gate_id="mobile-simulator-recovery-e2e",
                        evidence_run_id="evidence-run",
                        provisioning_run_id="provisioning-run",
                        required_capabilities=(
                            "mobile.social.actor-identity", "mobile.station-outage",
                            "mobile.simulator.appium-session",
                        ),
                    )
                    handler = provisioner._recovery_appium_handler
                    from tooling.acceptance.core.e2e_preflight import load_catalog
                    from tooling.acceptance.core._paths import REPO_ROOT
                    declared_timeout = load_catalog(
                        REPO_ROOT / "tooling/acceptance/gates.yaml"
                    )["mobile-simulator-recovery-e2e"]["timeout_seconds"]
                    self.assertEqual(
                        context_factory.call_args.kwargs["request_timeout_seconds"],
                        declared_timeout,
                    )
                    self.assertEqual(handler.allowed_operations, ("run_recovery_journey",))
                    context.register_capability.assert_any_call(
                        "mobile.simulator.appium-session", handler,
                    )
                    session = Mock(platform="ios")
                    handler._sessions["sim-ios"] = session
                    handler._native_recovery_scope = Mock(return_value=("original-scope",))
                    handler._recovery_deadline = time.monotonic() + 30
                    handler._recovery_terminal = True
                    handler._recovery_settled.clear()
                    operation = "native_recovery_begin_backup"
                    payload = {"clientId": "sim-ios"}
                    if qualified:
                        self.assertEqual(
                            handler.recovery_native_operation(operation, payload),
                            {"clientId": "sim-ios", "completed": True},
                        )
                        self.assertEqual(handler._native_recovery_phase, "backup")
                        self.assertEqual(handler._native_recovery_prompt_clients, {"sim-ios"})
                        handler._native_recovery_scope.assert_called_once_with("sim-ios")
                    else:
                        with self.assertRaises(EphemeralCapabilityBlocked):
                            handler.recovery_native_operation(operation, payload)
                        handler._native_recovery_scope.assert_not_called()
                        self.assertEqual(handler._native_recovery_phase, "")
                        self.assertEqual(handler._native_recovery_prompt_clients, set())
                    qualify.assert_called_once_with(session)
                    session.assert_not_called()
                    self.assertEqual(session.mock_calls, [])
