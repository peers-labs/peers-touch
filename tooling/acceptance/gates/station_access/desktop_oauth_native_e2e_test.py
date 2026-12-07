from __future__ import annotations

import hashlib
import hmac
import json
import subprocess
import threading
import time
import unittest
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

from tooling.acceptance.core import BlockedError, GateError, REPO_ROOT
from tooling.acceptance.drivers.native import MouseAction, NativeInputMode
from tooling.acceptance.gates.station_access.desktop_oauth_native_e2e import (
    ACCOUNT_IDENTITY_SUMMARY_SELECTOR,
    ACCOUNT_LOGIN_PROVIDER_SELECTOR,
    CHAT_NAV_SELECTOR,
    DesktopOAuthNativeGate,
    LEGACY_ACCOUNT_LOGIN_PROVIDER_FIELD_SELECTOR,
    OAUTH_AVATAR_URL,
    auth_anchor_samples_match_contract,
    auth_surface_geometry_matches_contract,
    find_people_scope_respects_client_boundary,
    is_native_tauri_url,
)
from tooling.acceptance.provisioners.station_access_desktop_oauth_native import (
    OAuthBridgeSignerCapabilityHandler,
    StationAccessDesktopOAuthNativeProvisioner,
    _station_restart_script,
    oauth_bridge_signature_message,
)


class _FakeSession:
    def __init__(self, response: object) -> None:
        self.response = response

    def execute_async_script(self, script: str, provider_id: str) -> object:
        self.script = script
        self.provider_id = provider_id
        return self.response


class _FakeRuntimeBinding:
    def __init__(self, binary_sha256: str) -> None:
        self.binary_sha256 = binary_sha256

    def runtime_identity(self) -> dict[str, object]:
        return {
            "cellId": "desktop-macos-native",
            "gateId": "station-access-desktop-oauth-native-e2e",
            "state": "LEASED",
            "source": {
                "commit": "a" * 40,
                "workspaceDigest": "clean",
                "binarySha256": self.binary_sha256,
            },
        }

    def binary_identity(self) -> dict[str, str]:
        return {
            "path": "/tmp/peers-touch-desktop",
            "sha256": "b" * 64,
            "sourceCommit": "a" * 40,
        }


class _FakeCapabilityClient:
    def __init__(self, response: dict[str, object]) -> None:
        self.response = response

    def invoke(
        self,
        capability_id: str,
        operation: str,
        payload: dict[str, object],
        *,
        timeout_seconds: float,
    ) -> dict[str, object]:
        self.capability_id = capability_id
        self.operation = operation
        self.payload = payload
        self.timeout_seconds = timeout_seconds
        return self.response


class _FakeNativeAdapter:
    def __init__(self) -> None:
        self.mouse_calls: list[tuple[tuple[MouseAction, ...], tuple[float, float]]] = []

    def content_origin(self, process_id: int) -> tuple[float, float]:
        self.process_id = process_id
        return 100.0, 200.0

    def post_mouse(
        self,
        actions: tuple[MouseAction, ...],
        point: tuple[float, float],
    ) -> None:
        self.mouse_calls.append((actions, point))


class _FakeHoverElement:
    text = "tooltip"

    def is_displayed(self) -> bool:
        return True


class _FakeHoverSession:
    process_id = 42

    def __init__(self, *, focused: bool = True, rendered: bool = True) -> None:
        self.focused = focused
        self.rendered = rendered

    def execute_script(self, script: str, *args: object) -> object:
        if "document.hasFocus" in script:
            return self.focused
        if "style.visibility" in script:
            self.visibility_script = script
            self.visibility_args = args
            return {"visible": self.rendered}
        if "getBoundingClientRect" in script:
            return {"x": 5.0, "y": 7.0}
        return None

    def find_elements(self, selector: str) -> list[_FakeHoverElement]:
        self.selector = selector
        return [_FakeHoverElement()]

    def semantic_hover(self, element: object) -> None:
        self.semantic_hover_element = element


class _FakeHoverRuntimeBinding:
    def __init__(
        self,
        adapter: _FakeNativeAdapter,
        input_mode: NativeInputMode = NativeInputMode.EXCLUSIVE_NATIVE_INPUT,
    ) -> None:
        self.native_adapter = adapter
        self.input_mode = input_mode
        self.activation_requested = False

    def request_cooperative_activation(
        self,
        target: _FakeHoverSession,
        sessions: tuple[_FakeHoverSession, ...],
    ) -> bool:
        self.activation_requested = sessions == (target,)
        target.focused = True
        return True


class DesktopOAuthNativeGateTest(unittest.TestCase):
    def test_auth_layout_accepts_the_original_centered_logo_and_shared_edges(self) -> None:
        self.assertTrue(auth_surface_geometry_matches_contract(self._auth_layout()))

    def test_auth_layout_rejects_placeholder_branding_or_changed_tile(self) -> None:
        for field, value in (("logoLoaded", False), ("logoSrc", "tauri://localhost/P.png")):
            with self.subTest(field=field):
                evidence = self._auth_layout()
                evidence[field] = value
                self.assertFalse(auth_surface_geometry_matches_contract(evidence))
        for field, value in (("centerX", 160), ("radius", "8px"), ("border", "1px")):
            with self.subTest(field=field):
                evidence = self._auth_layout()
                evidence["logo"][field] = value
                self.assertFalse(auth_surface_geometry_matches_contract(evidence))

    def test_auth_layout_rejects_misaligned_or_clipped_controls(self) -> None:
        for node, field, value in (
            ("station", "centerY", 615),
            ("station", "right", 343),
            ("station", "fontSize", "11px"),
            ("back", "right", 80),
            ("footer", "bottom", 658),
        ):
            with self.subTest(node=node, field=field):
                evidence = self._auth_layout()
                evidence[node][field] = value
                self.assertFalse(auth_surface_geometry_matches_contract(evidence))

    def test_auth_layout_requires_rendered_evidence(self) -> None:
        self.assertFalse(auth_surface_geometry_matches_contract({}))
        evidence = self._auth_layout()
        evidence["logo"] = None
        self.assertFalse(auth_surface_geometry_matches_contract(evidence))

    def test_auth_layout_requires_the_fixed_anchor_and_token_contour(self) -> None:
        for field, value in (("logoFilter", "none"), ("tokenContour", "drop-shadow(rgb(0, 0, 0) 0px 0px 8px)")):
            with self.subTest(field=field):
                evidence = self._auth_layout()
                evidence[field] = value
                self.assertFalse(auth_surface_geometry_matches_contract(evidence))
        evidence = self._auth_layout()
        evidence["logo"]["top"] = 72
        self.assertFalse(auth_surface_geometry_matches_contract(evidence))

    def test_anchor_samples_reject_intermediate_shift_and_missing_frames(self) -> None:
        sample = {"x": 132, "y": 64, "width": 96, "height": 96,
                  "viewportWidth": 360, "viewportHeight": 640}
        self.assertTrue(auth_anchor_samples_match_contract([sample, dict(sample)]))
        self.assertFalse(auth_anchor_samples_match_contract([sample]))
        self.assertFalse(auth_anchor_samples_match_contract([sample, {}]))
        for field in sample:
            with self.subTest(field=field):
                moved = {**sample, field: sample[field] + 2}
                self.assertFalse(auth_anchor_samples_match_contract([sample, moved, sample]))

    def test_actual_sampler_keeps_missing_intermediate_and_final_logo_frames(self) -> None:
        scripts = {}
        session = SimpleNamespace(
            execute_script=lambda script: scripts.update(start=script),
            execute_async_script=lambda script: scripts.update(finish=script),
        )
        DesktopOAuthNativeGate._start_auth_anchor_samples(session)
        DesktopOAuthNativeGate._finish_auth_anchor_samples(session)
        harness = r"""
const vm = require('node:vm');
const data = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
let missing = false, result, sequence = 0;
const queue = [];
const context = {
  window: {}, innerWidth: 360, innerHeight: 640,
  document: { querySelector: () => missing ? null : {
    getBoundingClientRect: () => ({x:132,y:64,width:96,height:96}),
  }},
  requestAnimationFrame: callback => { queue.push({id:++sequence,callback}); return sequence; },
  cancelAnimationFrame: id => { const index=queue.findIndex(row=>row.id===id); if(index>=0)queue.splice(index,1); },
};
vm.createContext(context);
vm.runInContext(data.start, context);
const frame = () => { const next = queue.shift(); if(next)next.callback(); };
if (data.mode === 'intermediate') { missing=true; frame(); frame(); frame(); missing=false; }
frame();
if (data.mode === 'final') missing=true;
context.finish = value => { result=value; };
vm.runInContext('(function(){'+data.finish+'})(finish)', context);
for(let index=0;result===undefined && index<10;index++)frame();
if(result===undefined)throw new Error('Original sampler did not finish');
process.stdout.write(JSON.stringify(result));
"""
        for mode in ("stable", "intermediate", "final"):
            with self.subTest(mode=mode):
                run = subprocess.run(["node", "-e", harness], input=json.dumps({**scripts, "mode": mode}),
                                     text=True, capture_output=True, timeout=10, check=True)
                samples = json.loads(run.stdout)
                self.assertEqual(auth_anchor_samples_match_contract(samples), mode == "stable")
                if mode != "stable":
                    self.assertTrue(any(row.get("missingLogo") for row in samples))

    @staticmethod
    def _auth_layout() -> dict[str, object]:
        return {
            "surface": {"top": 0, "left": 0, "right": 360, "bottom": 640, "centerX": 180},
            "logo": {"top": 64, "width": 96, "height": 96, "centerX": 180,
                     "radius": "20px", "border": "0px", "shadow": "none"},
            "logoLoaded": True, "logoSrc": "tauri://localhost/assets/peers-app-icon-original.png",
            "logoAlt": "Peers", "logoFit": "contain", "tokenRadius": "20px",
            "logoFilter": "drop-shadow(rgb(194, 192, 187) 0px 0px 1px)",
            "tokenContour": "drop-shadow(rgb(194, 192, 187) 0px 0px 1px)",
            "language": {"left": 12, "height": 28, "centerY": 610, "fontSize": "12px"},
            "station": {"right": 348, "height": 28, "centerY": 610, "fontSize": "12px"},
            "back": {"right": 348}, "footer": {"bottom": 640},
            "horizontalOverflow": False,
        }

    def test_account_navigation_waits_for_visible_product_controls(self) -> None:
        gate = DesktopOAuthNativeGate.__new__(DesktopOAuthNativeGate)
        actions = []
        session = SimpleNamespace(semantic_click=lambda element: actions.append(("click", element)))
        def visible(_session, selector, *, timeout):
            self.assertIs(_session, session)
            self.assertGreater(timeout, 0)
            actions.append(("visible", selector))
            return selector
        gate._wait_for_displayed = visible
        gate._open_account_identity_via_product(session)
        self.assertEqual(actions, [
            (operation, selector)
            for selector in (
                '[data-action-id="primary-nav.settings"]',
                '[data-settings-group="general"]',
                '[data-settings-section="account"]',
            )
            for operation in ("visible", "click")
        ])
        source = (
            REPO_ROOT
            / "apps/desktop/src/acceptance/station_access/harness.ts"
        ).read_text(encoding="utf-8")
        self.assertNotIn("openAccountIdentity", source)

    def test_chat_navigation_targets_the_production_action(self) -> None:
        self.assertEqual(
            CHAT_NAV_SELECTOR,
            '[data-action-id="primary-nav.chat"]',
        )

    def test_account_provider_targets_the_compact_identity_summary(self) -> None:
        self.assertEqual(
            ACCOUNT_IDENTITY_SUMMARY_SELECTOR,
            "[data-pt-account-identity-summary]",
        )
        self.assertEqual(
            ACCOUNT_LOGIN_PROVIDER_SELECTOR,
            "[data-pt-account-login-provider]",
        )
        self.assertEqual(
            LEGACY_ACCOUNT_LOGIN_PROVIDER_FIELD_SELECTOR,
            '[data-pt-account-identity="login-provider"]',
        )

    def test_accepts_federation_scope_without_member_station_topology(self) -> None:
        self.assertTrue(
            find_people_scope_respects_client_boundary(
                {
                    "all": {"label": "All"},
                    "federation": {
                        "name": "local",
                        "label": "Federation: local",
                        "ariaLabel": (
                            "Search every discoverable person in the local federation."
                        ),
                        "tooltip": (
                            "Search every discoverable person in the local federation."
                        ),
                    },
                    "memberStationSelectorCount": 0,
                }
            )
        )

    def test_rejects_member_station_topology_exposure(self) -> None:
        self.assertFalse(
            find_people_scope_respects_client_boundary(
                {
                    "all": {"label": "All"},
                    "federation": {
                        "name": "local",
                        "label": "Federation: local",
                        "ariaLabel": (
                            "Search every discoverable person in the local federation."
                        ),
                        "tooltip": (
                            "Search every discoverable person in the local federation."
                        ),
                    },
                    "memberStationSelectorCount": 1,
                }
            )
        )

    def test_hover_tooltip_uses_native_pointer_coordinates(self) -> None:
        gate = object.__new__(DesktopOAuthNativeGate)
        adapter = _FakeNativeAdapter()
        gate.runtime_binding = _FakeHoverRuntimeBinding(adapter)
        session = _FakeHoverSession()

        tooltip = gate._hover_tooltip(
            session,
            object(),
            "tooltip",
            timeout=0.1,
        )

        self.assertEqual(tooltip, "tooltip")
        self.assertEqual(session.selector, '[role="tooltip"]')
        self.assertEqual(
            adapter.mouse_calls,
            [
                ((MouseAction.MOVE,), (102.0, 202.0)),
                ((MouseAction.MOVE,), (105.0, 207.0)),
            ],
        )

    def test_hover_tooltip_focuses_native_window_before_pointer_move(self) -> None:
        gate = object.__new__(DesktopOAuthNativeGate)
        adapter = _FakeNativeAdapter()
        runtime_binding = _FakeHoverRuntimeBinding(adapter)
        gate.runtime_binding = runtime_binding
        session = _FakeHoverSession(focused=False)

        tooltip = gate._hover_tooltip(
            session,
            object(),
            "tooltip",
            timeout=0.1,
        )

        self.assertEqual(tooltip, "tooltip")
        self.assertTrue(runtime_binding.activation_requested)

    def test_hover_tooltip_uses_semantic_input_without_native_pointer(self) -> None:
        gate = object.__new__(DesktopOAuthNativeGate)
        adapter = _FakeNativeAdapter()
        gate.runtime_binding = _FakeHoverRuntimeBinding(
            adapter,
            NativeInputMode.SEMANTIC_NON_INTRUSIVE,
        )
        session = _FakeHoverSession(focused=False)
        trigger = object()

        tooltip = gate._hover_tooltip(
            session,
            trigger,
            "tooltip",
            timeout=0.1,
        )

        self.assertEqual(tooltip, "tooltip")
        self.assertIs(session.semantic_hover_element, trigger)
        self.assertEqual(adapter.mouse_calls, [])

    def test_tooltip_visibility_uses_rendered_layout(self) -> None:
        session = _FakeHoverSession(rendered=False)
        trigger = object()
        tooltip = object()

        self.assertFalse(
            DesktopOAuthNativeGate._element_is_visibly_rendered(
                session,
                trigger,
                tooltip,
            )
        )
        self.assertEqual(session.visibility_args, (trigger, tooltip))
        self.assertIn("aria-describedby", session.visibility_script)
        self.assertIn("effectiveOpacity >= 0.99", session.visibility_script)

    def test_accepts_routed_native_tauri_url(self) -> None:
        self.assertTrue(is_native_tauri_url("tauri://localhost"))
        self.assertTrue(
            is_native_tauri_url("tauri://localhost/settings?tab=account#identity")
        )

    def test_rejects_non_native_or_credentialed_url(self) -> None:
        for value in (
            "http://localhost/settings",
            "tauri://example.com/settings",
            "tauri://user@localhost/settings",
            "tauri://localhost:3410/settings",
            "not a url",
        ):
            with self.subTest(value=value):
                self.assertFalse(is_native_tauri_url(value))

    def test_accepts_pre_authentication_loopback_start(self) -> None:
        status = json.dumps(
            {
                "auth_url": (
                    "https://oauth.example/start?"
                    "return_to=http%3A%2F%2F127.0.0.1%3A49152%2Fcallback"
                    "%3Fsession_id%3Dlp-123"
                ),
                "session_id": "lp-123",
            }
        )
        session = _FakeSession(
            {
                "transport": "resolved",
                "value": {
                    "ok": True,
                    "data": {"status": status},
                },
            }
        )

        result = DesktopOAuthNativeGate._start_oauth(session, "github")

        self.assertEqual(result["provider"], "github")
        self.assertTrue(result["hasAuthorizationUrl"])
        self.assertTrue(result["hasLoopbackSession"])
        self.assertTrue(result["hasLoopbackCallback"])
        self.assertEqual(
            result["callbackUrl"],
            "http://127.0.0.1:49152/callback?session_id=lp-123",
        )
        self.assertIn("oauth2_start_loopback", session.script)
        self.assertIn("purpose: 'account_login'", session.script)
        self.assertEqual(session.provider_id, "github")

    def test_builds_deterministic_loopback_callback(self) -> None:
        callback_url = DesktopOAuthNativeGate._build_callback_url(
            "http://127.0.0.1:49152/callback?"
            "session_id=lp-123&purpose=account_login&"
            "receiver_challenge=receiver-proof",
            provider_id="github",
            provider_user_id="fixture-user",
            email="fixture@test.invalid",
            timestamp="2026-09-29T15:30:00Z",
            signature="a" * 64,
        )

        query = parse_qs(urlparse(callback_url).query)
        self.assertEqual(query["session_id"], ["lp-123"])
        self.assertEqual(query["provider"], ["github"])
        self.assertEqual(query["provider_user_id"], ["fixture-user"])
        self.assertEqual(query["email"], ["fixture@test.invalid"])
        self.assertEqual(query["avatar_url"], [OAUTH_AVATAR_URL])
        self.assertEqual(query["bridge_version"], ["v1"])
        self.assertEqual(query["site_id"], ["default"])
        self.assertEqual(query["purpose"], ["account_login"])
        self.assertEqual(query["receiver_id"], ["lp-123"])
        self.assertEqual(query["receiver_challenge"], ["receiver-proof"])
        self.assertEqual(query["email_verified"], ["true"])
        self.assertRegex(query["assertion_id"][0], r"^[0-9a-f]{64}$")
        self.assertEqual(query["ts"], ["2026-09-29T15:30:00Z"])
        self.assertEqual(query["sig"], ["a" * 64])

    def test_omits_missing_loopback_signature(self) -> None:
        callback_url = DesktopOAuthNativeGate._build_callback_url(
            "http://127.0.0.1:49152/callback?"
            "session_id=lp-123&purpose=account_login&"
            "receiver_challenge=receiver-proof&sig=stale",
            provider_id="github",
            provider_user_id="fixture-user",
            email="fixture@test.invalid",
            timestamp="2026-09-29T15:30:00Z",
            signature=None,
        )

        self.assertNotIn("sig", parse_qs(urlparse(callback_url).query))

    def test_signer_matches_oauth_client_canonical_message(self) -> None:
        secret = "isolated-native-oauth-secret"
        timestamp = "2026-09-29T15:30:00Z"
        fields = {
            "assertion_id": "a" * 64,
            "avatar_url": "https://example.test/avatar.png",
            "bridge_version": "v1",
            "display_name": "Alice Example",
            "email": "alice@example.test",
            "email_verified": "true",
            "provider": "github",
            "provider_user_id": "42",
            "purpose": "account_login",
            "receiver_challenge": (
                "YldFvi9dnPnO1KMwjEHki8bjxSoF5-7xwsrPIniWNjs"
            ),
            "receiver_id": "lp-test",
            "site_id": "default",
            "ts": timestamp,
            "union_id": "union-42",
            "username": "alice",
        }
        handler = OAuthBridgeSignerCapabilityHandler(secret)
        response = handler.invoke(
            "sign",
            {
                "fields": fields,
            },
            deadline_monotonic=time.monotonic() + 1,
            cancellation=threading.Event(),
        )
        expected_message = (
            "assertion_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
            "aaaaaaaaaaaaaaaa&avatar_url=https%3A%2F%2Fexample.test%2F"
            "avatar.png&bridge_version=v1&display_name=Alice+Example&"
            "email=alice%40example.test&email_verified=true&provider=github&"
            "provider_user_id=42&purpose=account_login&receiver_challenge="
            "YldFvi9dnPnO1KMwjEHki8bjxSoF5-7xwsrPIniWNjs&receiver_id="
            "lp-test&site_id=default&ts=2026-09-29T15%3A30%3A00Z&"
            "union_id=union-42&username=alice"
        )

        self.assertEqual(
            oauth_bridge_signature_message(fields),
            expected_message,
        )
        self.assertEqual(
            response["signature"],
            hmac.new(
                secret.encode(),
                expected_message.encode(),
                hashlib.sha256,
            ).hexdigest(),
        )
        self.assertTrue(handler.close().secrets_zeroized)

    def test_gate_requests_signature_without_receiving_secret(self) -> None:
        gate = object.__new__(DesktopOAuthNativeGate)
        client = _FakeCapabilityClient(
            {"algorithm": "HMAC-SHA256", "signature": "b" * 64}
        )
        gate.capability_client = client

        signed = gate._sign_callback(
            callback_url=(
                "http://127.0.0.1:49152/callback?"
                "session_id=lp-123&purpose=account_login&"
                "receiver_challenge=receiver-proof"
            ),
            provider_id="google",
            provider_user_id="fixture-user",
            email="fixture@test.invalid",
        )

        self.assertEqual(signed["signature"], "b" * 64)
        self.assertEqual(client.capability_id, "station-access.oauth-bridge-signer")
        self.assertEqual(client.operation, "sign")
        self.assertNotIn("secret", client.payload)
        self.assertEqual(
            client.payload["fields"]["receiver_id"],
            "lp-123",
        )
        self.assertEqual(
            client.payload["fields"]["purpose"],
            "account_login",
        )

    def test_signer_capability_rejects_mismatched_run_identity(self) -> None:
        provisioner = object.__new__(
            StationAccessDesktopOAuthNativeProvisioner
        )
        provisioner._bridge_secret = "isolated-native-oauth-secret"
        provisioner._evidence_run = SimpleNamespace(run_id="evidence-run")
        provisioner._manifest = SimpleNamespace(
            run_id="provisioning-run",
            is_ready=lambda: True,
        )

        with self.assertRaisesRegex(
            BlockedError,
            "authorities are not ready",
        ):
            provisioner.create_gate_launch_context(
                gate_id="station-access-desktop-oauth-native-e2e",
                evidence_run_id="wrong-evidence-run",
                provisioning_run_id="provisioning-run",
                required_capabilities=(
                    "station-access.oauth-bridge-signer",
                ),
            )

    def test_station_restart_injects_secret_only_through_stdin_override(self) -> None:
        command = (
            "docker compose --env-file $HOME/station.env -p pt-station "
            "-f $HOME/repo/tooling/docker/compose.yml --profile station "
            "--profile infra up -d station"
        )
        enabled = _station_restart_script(
            "repo",
            command,
            enable_bridge_secret=True,
        )
        disabled = _station_restart_script(
            "repo",
            command,
            enable_bridge_secret=False,
        )

        self.assertIn("IFS= read -r PEERS_OAUTH_BRIDGE_SECRET", enabled)
        self.assertIn("PEERS_OAUTH_BRIDGE_SECRET: ${PEERS_OAUTH_BRIDGE_SECRET:?}", enabled)
        self.assertNotIn("isolated-native-oauth-secret", enabled)
        self.assertIn("unset PEERS_OAUTH_BRIDGE_SECRET", disabled)
        self.assertNotIn("-f - up -d station", disabled)

    def test_rejects_unauthorized_pre_authentication_start(self) -> None:
        session = _FakeSession(
            {
                "transport": "resolved",
                "value": {
                    "ok": False,
                    "error": {
                        "code": "UNAUTHORIZED",
                        "message": "authentication required",
                    },
                },
            }
        )

        with self.assertRaisesRegex(
            GateError,
            "rejected before authentication",
        ):
            DesktopOAuthNativeGate._start_oauth(session, "google")

    def test_accepts_pre_authentication_loopback_cancellation(self) -> None:
        status = json.dumps(
            {
                "status": "cancelled",
            }
        )
        session = _FakeSession(
            {
                "transport": "resolved",
                "value": {
                    "ok": True,
                    "data": {"status": status},
                },
            }
        )

        result = DesktopOAuthNativeGate._cancel_oauth(session, "lp-123")

        self.assertTrue(result["cancelled"])
        self.assertEqual(result["status"], "cancelled")
        self.assertIn("oauth2_cancel_loopback", session.script)
        self.assertEqual(session.provider_id, "lp-123")

    def test_source_identity_binds_launched_binary_to_runtime_cell(self) -> None:
        gate = object.__new__(DesktopOAuthNativeGate)
        gate.manifest = {
            "state": "FIXTURE_READY",
            "gateId": "station-access-desktop-oauth-native-e2e",
            "source": {
                "commit": "a" * 40,
                "workspaceDigest": "clean",
            },
            "services": {
                "station": {
                    "liveCommit": "a" * 40,
                    "workspaceDigest": "clean",
                },
            },
        }
        gate.runtime_cell_manifest = {
            "cellId": "desktop-macos-native",
            "gateId": "station-access-desktop-oauth-native-e2e",
            "state": "LEASED",
            "source": {
                "commit": "a" * 40,
                "workspaceDigest": "clean",
                "binarySha256": "b" * 64,
            },
        }
        gate.runtime_binding = _FakeRuntimeBinding("b" * 64)

        identity = gate._source_identity()

        self.assertTrue(identity["verified"])

    def test_source_identity_rejects_runtime_binary_mismatch(self) -> None:
        gate = object.__new__(DesktopOAuthNativeGate)
        gate.manifest = {
            "state": "FIXTURE_READY",
            "gateId": "station-access-desktop-oauth-native-e2e",
            "source": {
                "commit": "a" * 40,
                "workspaceDigest": "clean",
            },
            "services": {
                "station": {
                    "liveCommit": "a" * 40,
                    "workspaceDigest": "clean",
                },
            },
        }
        gate.runtime_cell_manifest = {
            "cellId": "desktop-macos-native",
            "gateId": "station-access-desktop-oauth-native-e2e",
            "state": "LEASED",
            "source": {
                "commit": "a" * 40,
                "workspaceDigest": "clean",
                "binarySha256": "b" * 64,
            },
        }
        gate.runtime_binding = _FakeRuntimeBinding("c" * 64)

        identity = gate._source_identity()

        self.assertFalse(identity["verified"])


if __name__ == "__main__":
    unittest.main()
