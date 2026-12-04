from __future__ import annotations

import re
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from tooling.acceptance.core import EnvironmentContract, REPO_ROOT
from tooling.acceptance.provisioners import get_provisioner
from tooling.acceptance.provisioners.mobile_simulator import (
    ChatMixedNativeProvisioner,
    MobileSimulatorAppiumCapabilityHandler,
    StationAccessNativeProvisioner,
)
from tooling.acceptance.tests.test_mobile_simulator_provisioner import (
    FakeEvidenceRun,
    FakeParentSimulatorSession,
)


class StationAccessProvisioningContractTest(unittest.TestCase):
    def test_resolves_retained_native_environment(self) -> None:
        contract = EnvironmentContract.from_yaml(
            REPO_ROOT
            / "tooling"
            / "acceptance"
            / "environments"
            / "station-access-native.yaml"
        )
        provisioner = get_provisioner(
            contract,
            station_profiles={"station": "chat-native-disposable"},
        )
        self.assertIsInstance(provisioner, StationAccessNativeProvisioner)
        self.assertTrue(provisioner.requires_fixture_mutation)
        self.assertFalse(provisioner.resets_actor_continuity)
        self.assertFalse(provisioner.derives_fixture_federation_id)
        self.assertEqual(
            provisioner.gate_ids,
            {
                "station-access-auth-e2e",
                "station-access-federation-boundary-e2e",
                "station-access-scope-isolation-e2e",
            },
        )
        self.assertIn("session.logout", provisioner.child_harness_actions)
        self.assertIn(
            "federation.context.read",
            provisioner.child_harness_actions,
        )
        self.assertIn(
            "social.people.search",
            provisioner.child_harness_actions,
        )
        self.assertIn(
            "lifecycle.waitReady",
            provisioner.child_harness_actions,
        )
        self.assertIn(
            "recovery.snapshot",
            provisioner.child_harness_actions,
        )
        self.assertIn(
            "social.reconcile",
            provisioner.child_harness_actions,
        )

    def test_uses_the_active_reviewed_profile_without_local_cache(self) -> None:
        contract = EnvironmentContract.from_yaml(
            REPO_ROOT
            / "tooling"
            / "acceptance"
            / "environments"
            / "station-access-native.yaml"
        )
        provisioner = StationAccessNativeProvisioner(
            contract,
            station_profiles={"station": "chat-native-disposable"},
        )
        with patch(
            "tooling.acceptance.provisioners.mobile_simulator."
            "resolve_machine_profile_environment",
            return_value=(
                "chat-native-disposable",
                Path("/reviewed/profile.env.example"),
                4,
                {
                    "PT_DEV_PROFILE": "chat-native-disposable",
                    "PT_STATION_MODE": "remote",
                    "PT_STATION_URL": "https://station.example",
                    "PT_STATION_DEPLOY_ENV": "station-disposable",
                },
            ),
        ):
            merged = provisioner._inject_station_profile_bindings({})

        self.assertEqual(
            merged["PT_MOBILE_DIRECT_STATION_URL"],
            "https://station.example",
        )
        self.assertEqual(
            merged["PT_MOBILE_DIRECT_STATION_DEPLOY_ENV"],
            "station-disposable",
        )

    def test_access_desktop_clients_share_one_actor_identity_seed(
        self,
    ) -> None:
        actor_manifest = {
            "clients": [
                {
                    "id": "desktop-bob",
                    "actor": "bob",
                    "serviceId": "station",
                },
                {
                    "id": "desktop-bob-peer",
                    "actor": "bob",
                    "serviceId": "station",
                },
                {
                    "id": "sim-ios",
                    "actor": "bob",
                    "serviceId": "station",
                }
            ],
            "stations": {
                "station": {
                    "actors": [
                        {
                            "role": "bob",
                            "ptid": "ptid:bob",
                            "homeStationPeerId": "station-peer",
                        }
                    ]
                }
            },
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            clients = (
                SimpleNamespace(
                    id="desktop-bob",
                    actor="bob",
                    storage_root=str(root / "desktop-bob"),
                ),
                SimpleNamespace(
                    id="desktop-bob-peer",
                    actor="bob",
                    storage_root=str(root / "desktop-bob-peer"),
                ),
            )
            provisioner = StationAccessNativeProvisioner(
                EnvironmentContract.from_yaml(
                    REPO_ROOT / "tooling/acceptance/environments/station-access-native.yaml",
                ),
            )
            provisioner._actor_identity_seed_provider = MagicMock(
                return_value=b"\x01" * 32,
            )
            provisioner._prepare_desktop_actor_identity_fixtures(clients, actor_manifest)
            provisioner._actor_identity_seed_provider.assert_called_once_with(
                "station-peer", "ptid:bob", "bob",
            )
            identity_files = sorted(
                path for path in root.rglob("*") if path.is_file()
            )

            self.assertEqual(len(identity_files), 2)
            seeds = {
                path.read_text(encoding="ascii") for path in identity_files
            }
            self.assertEqual(len(seeds), 1)
            self.assertRegex(seeds.pop(), r"^[0-9a-f]{64}$")
            self.assertTrue(
                all(
                    path.stat().st_mode & 0o777 == 0o600
                    for path in identity_files
                )
            )
            manifest = {
                "services": {
                    "station": {
                        "kind": "station",
                        "runtimeIdentity": "station-peer",
                    }
                },
                "clients": [
                    {
                        "id": "desktop-bob",
                        "actor": "bob",
                        "runtime": "native-tauri",
                        "required_service_roles": ["station"],
                        "service_bindings": {
                            "station": {
                                "service_id": "station",
                                "required_kind": "station",
                            }
                        },
                        "storage_root": str(root / "desktop-bob"),
                    },
                    {
                        "id": "sim-ios",
                        "actor": "bob",
                        "runtime": "tauri-ios-simulator",
                        "required_service_roles": ["station"],
                        "service_bindings": {
                            "station": {
                                "service_id": "station",
                                "required_kind": "station",
                            }
                        },
                    },
                ],
                "mobileSimulator": {
                    "clientAssignments": {
                        "sim-ios": {
                            "actor": "bob",
                            "serviceId": "station",
                            "identitySourceClientId": "desktop-bob",
                        }
                    }
                },
            }
            session = MagicMock()
            session.call_action.return_value = {"prepared": True}
            handler = MobileSimulatorAppiumCapabilityHandler(
                manifest=manifest,
                artifact_writer=MagicMock(),
                session_factory=MagicMock(),
                harness_actions=(),
                child_harness_actions=(),
                actor_manifest=actor_manifest,
            )
            handler._active_binding_roles["sim-ios"] = "station"

            self.assertTrue(
                handler._prepare_shared_actor_identity(
                    "sim-ios",
                    session=session,
                )
            )

    def test_same_station_preparation_and_cleanup_preserve_existing_actors(self) -> None:
        from tooling.acceptance.fixtures.chat_native_reset import (
            fixture_federation_id_from_station_ids,
        )
        from tooling.acceptance.provisioners.mobile_service_bindings import (
            resolve_mobile_service_bindings,
        )

        for gate_id in (
            "chat-lifecycle-mixed-client-same-station-e2e",
            "social-same-station-mobile-desktop-e2e",
        ):
            with self.subTest(gate_id=gate_id):
                path = REPO_ROOT / "tooling/acceptance/environments/chat-mixed-native.yaml"
                owner = ChatMixedNativeProvisioner(EnvironmentContract.from_yaml(path))
                owner._select_same_station_topology(gate_id)
                self.assertFalse(owner.resets_actor_continuity)
                self.assertEqual(
                    {client.id: client.actor for client in owner.contract.clients},
                    {"desktop-alice": "alice", "sim-ios-peer": "bob"},
                )
                evidence = FakeEvidenceRun()
                owner.bind_evidence_run(evidence)
                bindings = resolve_mobile_service_bindings(
                    owner.contract, path, environment={
                        "PT_MOBILE_STATION_PRIMARY_URL": "https://station.example",
                        "PT_MOBILE_STATION_PRIMARY_DEPLOY_ENV": "fixture-station",
                    },
                )
                actor = lambda _url, _deployment, role: SimpleNamespace(
                    role=role, account_ref=f"station-account:{role}@p.t",
                    ptid=f"ptid:{role}", device_policy="persistent-acceptance",
                    display_name=role, federated_handle=f"@{role}@station.example",
                    home_station_peer_id="station-peer",
                )
                with (
                    patch("tooling.acceptance.provisioners.mobile_simulator.require_station_reset_authority"),
                    patch("tooling.acceptance.provisioners.mobile_simulator.verify_reset_target"),
                    patch("tooling.acceptance.provisioners.mobile_simulator.reset_fixture") as reset,
                    patch("tooling.acceptance.provisioners.mobile_simulator.resolve_actor_identity", side_effect=actor),
                    patch("tooling.acceptance.provisioners.mobile_simulator.prepare_bound_friendships"),
                    patch("tooling.acceptance.provisioners.mobile_simulator.prepare_federation_contexts",
                          return_value=fixture_federation_id_from_station_ids(("station-peer",))),
                ):
                    owner._prepare_actor_fixture_impl(gate_id, bindings, owner._load_overlay())
                    for _, cleanup in owner._cleanup_handlers:
                        cleanup()
                    reset.assert_not_called()
                self.assertFalse(any(name.startswith("actor-fixture:") for name, _ in owner._cleanup_handlers))

    def test_unselected_cross_station_fixture_retains_its_reset_policy(self) -> None:
        owner = ChatMixedNativeProvisioner(EnvironmentContract.from_yaml(
            REPO_ROOT / "tooling/acceptance/environments/chat-mixed-native.yaml",
        ))
        owner._select_same_station_topology("chat-lifecycle-group-live-e2e")
        self.assertTrue(owner.resets_actor_continuity)
        self.assertIsNone(owner._actor_identity_seed_provider)

    def test_retained_seed_reads_the_original_preset_fixture_and_rejects_drift(self) -> None:
        from tooling.acceptance.core import BlockedError
        from tooling.acceptance.provisioners.preset_actor import _identity_key_path

        owner = StationAccessNativeProvisioner(EnvironmentContract.from_yaml(
            REPO_ROOT / "tooling/acceptance/environments/station-access-native.yaml",
        ))
        owner._manifest = SimpleNamespace(services={
            "station": SimpleNamespace(
                service_kind="station", runtime_identity="station-peer",
                endpoint="https://station.example",
            ),
        })
        with tempfile.TemporaryDirectory() as directory:
            fixture_root = Path(directory)
            key = _identity_key_path(fixture_root, "station-peer", "ptid:bob")
            key.parent.mkdir(parents=True, exist_ok=True)
            key.write_text((b"\x01" * 32).hex(), encoding="ascii")
            key.chmod(0o600)
            identity = SimpleNamespace(
                actor=SimpleNamespace(ptid="ptid:bob"),
                fixture=SimpleNamespace(root=str(fixture_root)),
            )
            with patch(
                "tooling.acceptance.provisioners.mobile_simulator.resolve_existing_preset_actor_identity",
                return_value=identity,
            ) as resolve:
                self.assertEqual(
                    owner._retained_actor_identity_seed("station-peer", "ptid:bob", "bob"),
                    b"\x01" * 32,
                )
                self.assertEqual(resolve.call_args.kwargs["station_url"], "https://station.example")
                identity.actor.ptid = "ptid:foreign"
                with self.assertRaises(BlockedError):
                    owner._retained_actor_identity_seed("station-peer", "ptid:bob", "bob")
                resolve.reset_mock()
                with self.assertRaises(BlockedError):
                    owner._retained_actor_identity_seed("foreign-station", "ptid:bob", "bob")
                resolve.assert_not_called()


class RetainedMobileAuthenticationTest(unittest.TestCase):
    def handler_and_session(self, gate_id: str):
        manifest = {
            "gateId": gate_id,
            "services": {"station": {"kind": "station", "runtimeIdentity": "station-peer"}},
            "clients": [{
                "id": "sim-ios", "actor": "alice",
                "required_service_roles": ["station"],
                "service_bindings": {"station": {"service_id": "station", "required_kind": "station"}},
            }],
        }
        handler = MobileSimulatorAppiumCapabilityHandler(
            manifest=manifest, artifact_writer=MagicMock(), session_factory=MagicMock(),
            harness_actions=(), child_harness_actions=(),
            actor_manifest={
                "clients": [{"id": "sim-ios", "actor": "alice", "serviceId": "station"}],
                "stations": {"station": {"actors": [{"role": "alice", "ptid": "ptid:alice"}]}},
            },
        )
        handler._active_binding_roles["sim-ios"] = "station"
        handler._prepare_shared_actor_identity = MagicMock(return_value=True)
        session = FakeParentSimulatorSession("sim-ios")
        session.active_station_peer_id = "station-peer"
        session.actor_ptid = "ptid:alice"
        session.retained_drafts = {"chat:retained": "unfinished message"}
        original_call = session.call_action

        def call_action(action, payload=None):
            if action == "access.submit" and payload.get("kind") == "start" and session.actor_ptid:
                session.calls.append((action, dict(payload)))
                return {
                    "decision": {"state": "ACCESS_DECISION_STATE_GRANTED"},
                    "session": {
                        "actorPtid": session.actor_ptid, "stationPeerId": session.active_station_peer_id,
                        "token": "synthetic-secret",
                    },
                }
            if action == "session.logout":
                session.calls.append((action, dict(payload)))
                if payload.get("draftDisposition") == "discard":
                    session.retained_drafts.clear()
                session.actor_ptid = None
                return {"decision": {"state": "ACCESS_DECISION_STATE_ACTION_REQUIRED"}}
            return original_call(action, payload)

        session.call_action = call_action
        return handler, session

    def test_granted_access_reuses_exact_session_without_password_login(self) -> None:
        handler, session = self.handler_and_session("chat-lifecycle-mixed-client-same-station-e2e")
        result = handler._authenticate_fixture_actor("sim-ios", session=session)
        self.assertEqual(result["login"]["session"]["actorPtid"], "ptid:alice")
        self.assertNotIn("synthetic-secret", str(result))
        self.assertFalse(any(action == "session.logout" for action, _ in session.calls))
        self.assertFalse(any(payload.get("kind") == "login" for _, payload in session.calls))

    def test_foreign_retained_session_is_rejected_without_logout_or_login(self) -> None:
        handler, session = self.handler_and_session("chat-lifecycle-mixed-client-same-station-e2e")
        session.actor_ptid = "ptid:foreign"
        from tooling.acceptance.core import EphemeralCapabilityBlocked
        with self.assertRaises(EphemeralCapabilityBlocked):
            handler._authenticate_fixture_actor("sim-ios", session=session)
        self.assertFalse(any(action == "session.logout" for action, _ in session.calls))
        self.assertFalse(any(payload.get("kind") == "login" for _, payload in session.calls))

    def test_auth_gate_retains_drafts_then_observes_real_unauthenticated_scope(self) -> None:
        handler, session = self.handler_and_session("station-access-auth-e2e")
        result = handler._authenticate_fixture_actor("sim-ios", session=session)
        self.assertIsNone(result["preAuthenticationScope"]["activeActorPtid"])
        self.assertIsNone(result["preAuthenticationScope"]["runtimeStationPeerId"])
        self.assertEqual(session.retained_drafts, {"chat:retained": "unfinished message"})
        self.assertEqual(
            [(action, payload) for action, payload in session.calls if action == "session.logout"],
            [("session.logout", {"draftDisposition": "retain"})],
        )
        self.assertTrue(any(payload.get("kind") == "login" for _, payload in session.calls))


class DesktopPasswordStationInputContractTest(unittest.TestCase):
    endpoint = "http://10.37.52.145:18680"

    def session_and_wait(self, initial_view="station-add", conflicting_station=False):
        state = {"view": initial_view}
        session = MagicMock()

        def row(station, route, address):
            element = MagicMock()
            element.get_attribute.return_value = f"auth.station.{station}.{route}"
            element.find_element.return_value.get_attribute.return_value = address
            return element

        direct = row("verified", "direct-node", self.endpoint)
        alternate = row("foreign" if conflicting_station else "verified", "circuit-node", self.endpoint)
        unrelated = row("unrelated", "direct-other", "http://10.37.52.145:19999")

        def displayed(_session, selector, timeout):
            views = re.findall(r'data-view="([^"]+)"', selector)
            if views:
                self.assertIn(state["view"], views)
            element = SimpleNamespace(selector=selector)
            element.get_attribute = lambda key: self.endpoint if key == "title" else state["view"]
            return element

        def click(element):
            if element is direct or element is alternate or element is unrelated:
                state["view"] = "station-preview"
            else:
                state["view"] = {
                    '[data-action-id="auth.check-station"]': "stations",
                    '[data-action-id="auth.add-confirm"]': "station-added",
                    '[data-action-id="auth.station-continue"]': "signin",
                    '[data-action-id="auth.submit"]': "set-pin",
                }.get(element.selector, state["view"])

        session.execute_script.side_effect = lambda *_: state["view"]
        session.semantic_click.side_effect = click
        session.find_elements.side_effect = lambda selector: (
            [unrelated, direct, alternate] if selector == ".ptc-auth-station-row" else []
        )
        return session, displayed, direct, alternate

    def test_first_station_selects_verified_endpoint_with_multiple_routes_before_credentials(self):
        from tooling.acceptance.gates.station_access.desktop_oauth_native_e2e import DesktopOAuthNativeGate
        session, displayed, direct, alternate = self.session_and_wait()
        with patch.object(DesktopOAuthNativeGate, "_wait_for_displayed", side_effect=displayed):
            decision = DesktopOAuthNativeGate.sign_in_with_password(
                session, "alice@p.t", "test-password", station_url=self.endpoint,
            )
        self.assertEqual(decision, "set-pin")
        clicks = [call.args[0] for call in session.semantic_click.call_args_list]
        self.assertIn(direct, clicks)
        self.assertNotIn(alternate, clicks)
        fields = [call.args[0].selector for call in session.semantic_replace_text.call_args_list]
        self.assertEqual(fields, [
            '[data-auth-focus="address"]', '[data-auth-focus="email"]', '[data-auth-focus="password"]',
        ])
        self.assertIn('[data-action-id="auth.station-continue"]', [
            element.selector for element in clicks if hasattr(element, "selector")
        ])

    def test_same_endpoint_with_different_station_identities_never_submits_credentials(self):
        from tooling.acceptance.core import GateError
        from tooling.acceptance.gates.station_access.desktop_oauth_native_e2e import DesktopOAuthNativeGate
        session, displayed, _, _ = self.session_and_wait("stations", conflicting_station=True)
        with patch.object(DesktopOAuthNativeGate, "_wait_for_displayed", side_effect=displayed):
            with self.assertRaisesRegex(GateError, "one visible Station"):
                DesktopOAuthNativeGate.sign_in_with_password(
                    session, "alice@p.t", "test-password", station_url=self.endpoint,
                )
        session.semantic_click.assert_not_called()
        session.semantic_replace_text.assert_not_called()


if __name__ == "__main__":
    unittest.main()
