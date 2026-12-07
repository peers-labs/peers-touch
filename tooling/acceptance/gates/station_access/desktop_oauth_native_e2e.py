#!/usr/bin/env python3
"""Native Desktop proof for OAuth loopback startup before authentication."""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import time
from collections.abc import Mapping
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse
from urllib.request import ProxyHandler, build_opener

from tooling.acceptance.core import (
    AcceptanceGate,
    EphemeralGateClient,
    GateError,
    REPO_ROOT,
    call_async_harness,
    load_runtime_manifest,
)
from tooling.acceptance.drivers.native import (
    MouseAction,
    NativeInputMode,
    resolve_native_desktop_runtime,
)
from tooling.acceptance.drivers.tauri import TauriSession
from tooling.acceptance.gates.station_access.desktop_loading_motion import DesktopLoadingMotionCapture


GATE_ID = "station-access-desktop-oauth-native-e2e"
CLIENT_ID = "oauth-login"
SIGNER_CAPABILITY_ID = "station-access.oauth-bridge-signer"
SIGN_OPERATION = "sign"
PROVIDERS = ("github", "google")
OAUTH_AVATAR_URL = "https://avatars.githubusercontent.com/u/583231?v=4"
CHAT_NAV_SELECTOR = '[data-action-id="primary-nav.chat"]'
ACCOUNT_IDENTITY_SUMMARY_SELECTOR = "[data-pt-account-identity-summary]"
ACCOUNT_LOGIN_PROVIDER_SELECTOR = "[data-pt-account-login-provider]"
LEGACY_ACCOUNT_LOGIN_PROVIDER_FIELD_SELECTOR = (
    '[data-pt-account-identity="login-provider"]'
)
REQUIRED_ASSERTIONS = frozenset(
    {
        "native_login_surface_is_unauthenticated",
        "auth_logo_and_controls_match_layout_contract",
        "auth_anchor_survives_account_and_method_changes",

        "native_loading_logo_stays_centered_during_ready_motion",
        "auth_back_restores_login_from_station_management",
        "github_loopback_starts_before_authentication",
        "google_loopback_starts_before_authentication",
        "github_loopback_cancels_before_authentication",
        "google_loopback_cancels_before_authentication",
        "oauth_callback_rejects_missing_signature",
        "oauth_callback_rejects_incorrect_signature",
        "oauth_failure_allows_retry",
        "oauth_callback_creates_station_session",
        "oauth_callback_restores_authenticated_identity",
        "oauth_identity_projection_is_consistent",
        "account_identity_ui_shows_provider_and_ptid",
        "find_people_scope_excludes_member_station_topology",
        "native_runtime_is_source_bound",
        "native_runtime_cleanup",
    }
)


def is_native_tauri_url(value: str) -> bool:
    try:
        parsed = urlparse(value)
        port = parsed.port
    except ValueError:
        return False
    return (
        parsed.scheme == "tauri"
        and parsed.hostname == "localhost"
        and parsed.username is None
        and parsed.password is None
        and port is None
    )


def auth_surface_geometry_matches_contract(evidence: Mapping[str, object]) -> bool:
    try:
        surface, logo = evidence["surface"], evidence["logo"]
        language, station, back = evidence["language"], evidence["station"], evidence["back"]
        checks = [
            evidence["logoLoaded"] is True,
            evidence["logoAlt"] == "Peers",
            bool(re.search(r"/peers-app-icon(?:-[A-Za-z0-9_-]+)?\.png$", urlparse(str(evidence["logoSrc"])).path)),
            abs(logo["width"] - 96) <= 1,
            abs(logo["height"] - 96) <= 1,
            abs(logo["centerX"] - surface["centerX"]) <= 1,
            abs(logo["top"] - surface["top"] - 64) <= 1,
            logo["radius"] == evidence["tokenRadius"],
            logo["border"] == "0px" and logo["shadow"] == "none",
            evidence["logoFilter"] != "none",
            evidence["logoFilter"] == evidence["tokenContour"],
            evidence["logoFit"] == "contain",
            evidence["footer"]["bottom"] <= surface["bottom"] + 1,
            evidence["horizontalOverflow"] is False,
        ]
        if station is not None:
            checks.extend([
                abs(language["height"] - station["height"]) <= 1,
                abs(language["centerY"] - station["centerY"]) <= 1,
                abs(language["left"] - surface["left"] - (surface["right"] - station["right"])) <= 1,
                language["fontSize"] == station["fontSize"],
            ])
            if back is not None:
                checks.append(abs(back["right"] - station["right"]) <= 1)
        if back is not None:
            checks.append(abs(surface["right"] - back["right"] - 12) <= 1)
        return all(checks)
    except (KeyError, TypeError, ValueError):
        return False


def auth_anchor_samples_match_contract(samples: list[dict[str, object]]) -> bool:
    """Compare actual paint samples, including intermediate and scroll frames."""
    if len(samples) < 2:
        return False
    try:
        first = samples[0]
        return all(
            all(abs(float(row[key]) - float(first[key])) <= 1
                for key in ("x", "y", "width", "height", "viewportWidth", "viewportHeight"))
            and abs(float(row["width"]) - 96) <= 1
            and abs(float(row["height"]) - 96) <= 1
            for row in samples
        )
    except (KeyError, TypeError, ValueError):
        return False


def find_people_scope_respects_client_boundary(
    evidence: Mapping[str, object],
) -> bool:
    all_scope = evidence.get("all")
    federation = evidence.get("federation")
    if not isinstance(all_scope, Mapping) or not isinstance(federation, Mapping):
        return False
    all_label = str(all_scope.get("label") or "").strip()
    federation_label = str(federation.get("label") or "").strip()
    federation_aria = str(federation.get("ariaLabel") or "").strip()
    return (
        all_label == "All"
        and federation.get("name") == "local"
        and federation_label == "Federation: local"
        and bool(federation_aria)
        and federation.get("tooltip") == federation_aria
        and evidence.get("memberStationSelectorCount") == 0
    )


OAUTH_START_SCRIPT = """
const providerId = arguments[0];
const done = arguments[arguments.length - 1];
const internals = window.__TAURI_INTERNALS__;
if (!internals || typeof internals.invoke !== 'function') {
  done({ transport: 'missing', error: 'Tauri invoke is unavailable' });
  return;
}
let settled = false;
const finish = (value) => {
  if (settled) return;
  settled = true;
  window.clearTimeout(timer);
  done(value);
};
const timer = window.setTimeout(
  () => finish({ transport: 'timeout', error: 'oauth2_start_loopback timed out' }),
  10000,
);
Promise.resolve(internals.invoke('oauth2_start_loopback', {
  input: {
    id: providerId,
    environment: 'prod',
    purpose: 'account_login',
  },
})).then(
  (value) => finish({ transport: 'resolved', value }),
  (error) => finish({
    transport: 'rejected',
    error: {
      code: error?.code || error?.error?.code || '',
      message: error?.message || error?.error?.message || String(error),
    },
  }),
);
"""
OAUTH_CANCEL_SCRIPT = """
const sessionId = arguments[0];
const done = arguments[arguments.length - 1];
const internals = window.__TAURI_INTERNALS__;
Promise.resolve(internals.invoke('oauth2_cancel_loopback', {
  input: { session_id: sessionId },
})).then(
  (value) => done({ transport: 'resolved', value }),
  (error) => done({
    transport: 'rejected',
    error: {
      code: error?.code || error?.error?.code || '',
      message: error?.message || error?.error?.message || String(error),
    },
  }),
);
"""
OAUTH_POLL_SCRIPT = """
const sessionId = arguments[0];
const done = arguments[arguments.length - 1];
const internals = window.__TAURI_INTERNALS__;
Promise.resolve(internals.invoke('oauth2_poll_loopback', {
  input: { session_id: sessionId },
})).then(
  (value) => done({ transport: 'resolved', value }),
  (error) => done({
    transport: 'rejected',
    error: {
      code: error?.code || error?.error?.code || '',
      message: error?.message || error?.error?.message || String(error),
    },
  }),
);
"""


class DesktopOAuthNativeGate(AcceptanceGate):
    gate_id = GATE_ID
    phase = "SAL-OAUTH"
    bom = ("SAL-OAUTH-01",)
    spec = ("station-access-desktop-oauth-preauth",)

    def __init__(self, capability_client: EphemeralGateClient) -> None:
        super().__init__()
        self.capability_client = capability_client
        manifest_path = os.environ.get(
            "PT_ACCEPTANCE_RUNTIME_MANIFEST",
            "",
        ).strip()
        if not manifest_path:
            raise GateError("PT_ACCEPTANCE_RUNTIME_MANIFEST is required")
        self.manifest = load_runtime_manifest(Path(manifest_path), self.gate_id)
        self.report.manifest = self.manifest
        runtime_cell_manifest_path = os.environ.get(
            "PT_ACCEPTANCE_RUNTIME_CELL_MANIFEST",
            "",
        ).strip()
        if not runtime_cell_manifest_path:
            raise GateError("PT_ACCEPTANCE_RUNTIME_CELL_MANIFEST is required")
        try:
            runtime_cell_manifest = json.loads(
                Path(runtime_cell_manifest_path).read_text(encoding="utf-8")
            )
        except (OSError, json.JSONDecodeError) as error:
            raise GateError(
                f"Desktop OAuth runtime-cell manifest is invalid: {error}"
            ) from error
        self.runtime_cell_manifest = self._mapping(
            runtime_cell_manifest,
            "runtime-cell manifest",
        )
        source = self._mapping(self.manifest.get("source"), "runtime source")
        source_commit = str(source.get("commit") or "")
        if source.get("workspaceDigest") != "clean" or not source_commit:
            raise GateError("Desktop OAuth native proof requires clean source")
        cell_id = os.environ.get("PT_ACCEPTANCE_RUNTIME_CELL", "").strip()
        if cell_id != "desktop-macos-native":
            raise GateError(
                "Desktop OAuth native proof requires desktop-macos-native"
            )
        self.runtime_binding = resolve_native_desktop_runtime(
            cell_id,
            gate_id=self.gate_id,
            source_commit=source_commit,
        )
        self.runtime_binding.set_runtime_manifest(self.manifest)
        self.report.runtime["desktopInputMode"] = (
            self.runtime_binding.input_mode.value
        )

    def run(self) -> dict[str, Any]:
        client = self._client()
        session: TauriSession | None = None
        cleanup: dict[str, Any] = {}
        find_people_scopes: dict[str, Any] = {}
        try:
            session = self.runtime_binding.create_bound_session(CLIENT_ID)
            login_card = self._wait_for_displayed(
                session,
                '[data-ui-surface="auth"]',
                timeout=30,
            )
            identity = self._mapping(
                call_async_harness(
                    session,
                    "identityState",
                    {},
                    namespace="stationAccess",
                    script_timeout=10,
                ),
                "Desktop pre-authentication identity",
            )
            self.save_screenshot(session, "desktop-oauth-pre-auth")
            self.save_dom(session, "desktop-oauth-pre-auth")
            self.assert_condition(
                "native_login_surface_is_unauthenticated",
                login_card.is_displayed()
                and identity.get("authenticated") is False
                and not identity.get("actorPtid"),
                json.dumps(identity, sort_keys=True),
            )
            self._verify_auth_layout_and_back(session)

            providers = {
                provider_id: self._start_oauth(session, provider_id)
                for provider_id in PROVIDERS
            }
            for provider_id in PROVIDERS:
                self.assert_condition(
                    f"{provider_id}_loopback_starts_before_authentication",
                    providers[provider_id]["transport"] == "resolved"
                    and providers[provider_id]["hasAuthorizationUrl"] is True
                    and providers[provider_id]["hasLoopbackSession"] is True
                    and providers[provider_id]["hasLoopbackCallback"] is True,
                    json.dumps(providers[provider_id], sort_keys=True),
                )
                cancellation = self._cancel_oauth(
                    session,
                    providers[provider_id]["sessionId"],
                )
                providers[provider_id]["cancellation"] = cancellation
                self.assert_condition(
                    f"{provider_id}_loopback_cancels_before_authentication",
                    cancellation["transport"] == "resolved"
                    and cancellation["cancelled"] is True
                    and cancellation["status"] == "cancelled",
                    json.dumps(cancellation, sort_keys=True),
                )

            signature_failures: dict[str, Any] = {}
            for failure_name, signature in (
                ("missing", None),
                ("incorrect", "0" * 64),
            ):
                failed_start = self._start_oauth_via_product(session, "github")
                failed_callback = self._send_callback(
                    failed_start["callbackUrl"],
                    provider_id="github",
                    provider_user_id="acceptance-native-oauth",
                    email="oauth.acceptance@test.invalid",
                    signature=signature,
                )
                failed_result = self._poll_oauth_terminal(
                    session,
                    failed_start["sessionId"],
                )
                product_failure = self._complete_oauth_failure_via_product(
                    session,
                    "github",
                )
                signature_failures[failure_name] = {
                    "callback": failed_callback,
                    "loopback": failed_result,
                    "productFlow": product_failure,
                }
                self.assert_condition(
                    f"oauth_callback_rejects_{failure_name}_signature",
                    failed_callback["statusCode"] == 200
                    and failed_result["completed"] is True
                    and failed_result["status"] == "failed"
                    and bool(failed_result["error"])
                    and product_failure["rejected"] is True,
                    json.dumps(signature_failures[failure_name], sort_keys=True),
                )

            login_start = self._start_oauth_via_product(session, "github")
            signed_callback = self._sign_callback(
                callback_url=login_start["callbackUrl"],
                provider_id="github",
                provider_user_id="acceptance-native-oauth",
                email="oauth.acceptance@test.invalid",
            )
            callback = self._send_callback(
                login_start["callbackUrl"],
                provider_id="github",
                provider_user_id="acceptance-native-oauth",
                email="oauth.acceptance@test.invalid",
                timestamp=signed_callback["timestamp"],
                signature=signed_callback["signature"],
            )
            callback_result = self._poll_oauth_terminal(
                session,
                login_start["sessionId"],
            )
            with tempfile.TemporaryDirectory(prefix="pt-auth-loading-motion-") as directory:
                pixels = DesktopLoadingMotionCapture(
                    session.process_id or 0, Path(directory),
                    reduced_motion=bool(session.execute_script(
                        "return matchMedia('(prefers-reduced-motion: reduce)').matches",
                    )),
                    session=session,
                )
                try:
                    with pixels:
                        authenticated_identity = self._complete_oauth_via_product(session, "github")
                        self._wait_for_displayed(session, CHAT_NAV_SELECTOR, timeout=30)
                        pixels.wait_for_release()
                finally:
                    # Preserve failure pixels before TemporaryDirectory cleans up.
                    for file in sorted(Path(directory).iterdir()):
                        self.report.add_evidence_file(
                            f"desktop-auth-{file.stem}", file, destination_dir=self.evidence_dir,
                        )
                motion = pixels.verify()
                self.report.add_evidence_file(
                    "desktop-auth-native-loading-proof",
                    Path(directory) / "native-loading-proof.json",
                    destination_dir=self.evidence_dir,
                )
                self.assert_condition(
                    "native_loading_logo_stays_centered_during_ready_motion",
                    motion["status"] in ("PASS", "NOT_APPLICABLE"),
                    json.dumps(motion, sort_keys=True),
                )
            login_surface_visible = any(
                element.is_displayed()
                for element in session.find_elements('[data-ui-surface="auth"]')
            )
            providers["github"]["loginProof"] = {
                "callback": callback,
                "loopback": callback_result,
                "identity": authenticated_identity,
                "loginSurfaceVisible": login_surface_visible,
                "signatureFailures": signature_failures,
            }
            actor_ptid = str(authenticated_identity.get("actorPtid") or "")
            self.assert_condition(
                "oauth_failure_allows_retry",
                all(
                    failure["productFlow"]["rejected"] is True
                    for failure in signature_failures.values()
                )
                and callback_result["completed"] is True
                and callback_result["status"] == "completed",
                json.dumps(providers["github"]["loginProof"], sort_keys=True),
            )
            self.assert_condition(
                "oauth_callback_creates_station_session",
                callback["statusCode"] == 200
                and callback_result["completed"] is True
                and callback_result["status"] == "completed"
                and actor_ptid.startswith("ptid:"),
                json.dumps(providers["github"]["loginProof"], sort_keys=True),
            )
            self.assert_condition(
                "oauth_callback_restores_authenticated_identity",
                authenticated_identity.get("authenticated") is True
                and authenticated_identity.get("lifecycleState") == "ready"
                and authenticated_identity.get("phaseKind") != "accountGate"
                and actor_ptid.startswith("ptid:")
                and not login_surface_visible,
                json.dumps(authenticated_identity, sort_keys=True),
            )
            identity_projection = self._mapping(
                call_async_harness(
                    session,
                    "oauthIdentityProjection",
                    {},
                    namespace="stationAccess",
                    script_timeout=30,
                ),
                "Desktop OAuth identity projection",
            )
            providers["github"]["identityProjection"] = identity_projection
            projected_avatar = str(identity_projection.get("profileAvatarUrl") or "")
            self.assert_condition(
                "oauth_identity_projection_is_consistent",
                identity_projection.get("actorPtid") == actor_ptid
                and identity_projection.get("profilePtid") == actor_ptid
                and identity_projection.get("sessionProvider") == "github"
                and identity_projection.get("accountProvider") == "github"
                and bool(projected_avatar)
                and identity_projection.get("sessionAvatarUrl") == projected_avatar
                and identity_projection.get("accountAvatarUrl") == projected_avatar,
                json.dumps(identity_projection, sort_keys=True),
            )

            self._open_account_identity_via_product(session)
            account_avatar = self._wait_for_displayed(
                session,
                "[data-pt-account-avatar-url]",
                timeout=20,
            )
            account_ptid = self._wait_for_displayed(
                session,
                '[data-pt-account-identity="ptid"]',
                timeout=20,
            )
            account_provider = self._wait_for_displayed(
                session,
                ACCOUNT_LOGIN_PROVIDER_SELECTOR,
                timeout=20,
            )
            account_provider_summary = self._mapping(
                session.execute_script(
                    """
                    const provider = arguments[0];
                    return {
                      inIdentitySummary: Boolean(
                        provider.closest(arguments[1])
                      ),
                      legacyFieldCount: document.querySelectorAll(
                        arguments[2]
                      ).length,
                    };
                    """,
                    account_provider,
                    ACCOUNT_IDENTITY_SUMMARY_SELECTOR,
                    LEGACY_ACCOUNT_LOGIN_PROVIDER_FIELD_SELECTOR,
                ),
                "Desktop Account provider summary",
            )
            account_ui = {
                "avatarUrl": account_avatar.get_attribute(
                    "data-pt-account-avatar-url"
                ),
                "ptid": account_ptid.text,
                "provider": account_provider.text,
                "providerInIdentitySummary": account_provider_summary.get(
                    "inIdentitySummary"
                ),
                "legacyProviderFieldCount": account_provider_summary.get(
                    "legacyFieldCount"
                ),
            }
            providers["github"]["accountUi"] = account_ui
            self.assert_condition(
                "account_identity_ui_shows_provider_and_ptid",
                account_ui["avatarUrl"] == projected_avatar
                and actor_ptid in account_ui["ptid"]
                and account_ui["provider"] == "GitHub"
                and account_ui["providerInIdentitySummary"] is True
                and account_ui["legacyProviderFieldCount"] == 0,
                json.dumps(account_ui, sort_keys=True),
            )
            self.save_screenshot(session, "desktop-oauth-authenticated")
            self.save_dom(session, "desktop-oauth-authenticated")

            find_people_scopes = self._find_people_scope_evidence(session)
            self.assert_condition(
                "find_people_scope_excludes_member_station_topology",
                find_people_scope_respects_client_boundary(find_people_scopes),
                json.dumps(find_people_scopes, sort_keys=True),
            )
            self.save_screenshot(session, "desktop-oauth-find-people-scopes")
            self.save_dom(session, "desktop-oauth-find-people-scopes")

            source_identity = self._source_identity()
            document_url = session.get_current_url()
            self.assert_condition(
                "native_runtime_is_source_bound",
                is_native_tauri_url(document_url)
                and source_identity["verified"] is True,
                json.dumps(
                    {
                        "documentUrl": document_url,
                        "sourceIdentity": source_identity,
                    },
                    sort_keys=True,
                ),
            )
            # This prepares the saved-account fixture from the real OAuth login.
            # The measured account/method transitions below use visible controls.
            call_async_harness(session, "sessionLogout", {}, namespace="chat", script_timeout=30)
            self._wait_for_displayed(
                session, '[data-ui-surface="auth"][data-view="accounts"]', timeout=30,
            )
            self._verify_account_and_method_anchor(session)
        finally:
            if session is not None:
                session.stop()
                self.save_app_log(session, "desktop-oauth-pre-auth")
            cleanup = self.runtime_binding.finalize_cleanup(
                [session] if session is not None else [],
                {CLIENT_ID: client},
            )
            self.report.runtime["cleanup"] = cleanup

        self.assert_condition(
            "native_runtime_cleanup",
            cleanup.get("portsReleased") is True
            and cleanup.get("processesReleased") is True
            and cleanup.get("storageReleased") is True
            and not cleanup.get("cleanupErrors"),
            json.dumps(cleanup, sort_keys=True),
        )
        assertions = {assertion.name for assertion in self.report.assertions}
        missing = REQUIRED_ASSERTIONS - assertions
        if missing:
            raise GateError(
                f"Desktop OAuth native assertions are missing: {sorted(missing)}"
            )
        return {
            "environment": "station-access-desktop-oauth-native",
            "runtimeCell": "desktop-macos-native",
            "journey": "station-access-desktop-oauth-preauth",
            "providers": providers,
            "findPeopleScopes": find_people_scopes,
            "sourceIdentity": source_identity,
            "cleanup": cleanup,
        }

    def _client(self) -> dict[str, Any]:
        clients = self.manifest.get("clients")
        if not isinstance(clients, list):
            raise GateError("Desktop OAuth runtime clients are missing")
        matches = [
            dict(client)
            for client in clients
            if isinstance(client, Mapping) and client.get("id") == CLIENT_ID
        ]
        if len(matches) != 1:
            raise GateError("Desktop OAuth runtime requires exactly one login client")
        return matches[0]

    @staticmethod
    def _wait_for_displayed(
        session: TauriSession,
        selector: str,
        *,
        timeout: float,
    ) -> Any:
        deadline = time.monotonic() + timeout
        last_error: Exception | None = None
        while time.monotonic() < deadline:
            try:
                element = session.find_element(selector, timeout=1)
                if element.is_displayed():
                    return element
            except Exception as error:  # noqa: BLE001 - retained for evidence.
                last_error = error
            time.sleep(0.1)
        suffix = f"; last error: {last_error}" if last_error else ""
        raise GateError(
            f"Desktop OAuth element did not become visible: {selector}{suffix}"
        )

    def _open_account_identity_via_product(self, session: TauriSession) -> None:
        for selector in (
            '[data-action-id="primary-nav.settings"]',
            '[data-settings-group="general"]',
            '[data-settings-section="account"]',
        ):
            session.semantic_click(self._wait_for_displayed(session, selector, timeout=20))

    @staticmethod
    def sign_in_with_password(
        session: TauriSession, account: str, password: str, *,
        station_url: str | None = None,
    ) -> str:
        """Submit real controls; return the visible decision without skipping PIN."""
        wait = DesktopOAuthNativeGate._wait_for_displayed
        view = session.execute_script(
            "return document.querySelector('[data-ui-surface=auth]')?.dataset.view"
        )
        if station_url is not None:
            parsed = urlparse(station_url)
            if parsed.scheme not in {"http", "https"} or parsed.hostname in {
                None, "localhost", "127.0.0.1", "::1",
            }:
                raise GateError("Password preparation requires the verified remote Station endpoint")
            expected = station_url.rstrip("/")
            if view == "station-add":
                session.semantic_replace_text(wait(
                    session, '[data-auth-focus="address"]', timeout=20,
                ), station_url)
                session.semantic_click(wait(
                    session, '[data-action-id="auth.check-station"]', timeout=20,
                ))
                view = wait(
                    session, '[data-ui-surface="auth"][data-view="stations"],'
                    '[data-ui-surface="auth"][data-view="station-preview"]', timeout=30,
                ).get_attribute("data-view")
            if view == "stations":
                matches = [
                    row for row in session.find_elements(".ptc-auth-station-row")
                    if (row.find_element("css selector", ".ptc-auth-row-text > span")
                        .get_attribute("title") or "").rstrip("/") == expected
                ]
                station_ids = {
                    (row.get_attribute("data-action-id") or "")
                    .partition("auth.station.")[2].partition(".")[0]
                    for row in matches
                }
                if len(station_ids) != 1 or "" in station_ids:
                    raise GateError(
                        f"Verified endpoint must identify one visible Station; found {len(station_ids)}"
                    )
                # Native discovery verifies every route and orders Direct first.
                # Multiple routes for that one Station retain their distinct rows.
                session.semantic_click(matches[0])
                wait(session, '[data-ui-surface="auth"][data-view="station-preview"]', timeout=30)
                view = "station-preview"
            if view == "station-preview":
                address = wait(session, ".ptc-auth-address", timeout=20).get_attribute("title")
                if (address or "").rstrip("/") != expected:
                    raise GateError("Station preview differs from the verified endpoint")
                use_station = session.find_elements('[data-action-id="auth.use-station"]')
                session.semantic_click(use_station[0] if use_station else wait(
                    session, '[data-action-id="auth.add-confirm"]', timeout=20,
                ))
                view = wait(
                    session, '[data-ui-surface="auth"][data-view="station-added"],'
                    '[data-ui-surface="auth"][data-view="signin"],'
                    '[data-ui-surface="auth"][data-view="accounts"]', timeout=30,
                ).get_attribute("data-view")
            if view == "station-added":
                session.semantic_click(wait(
                    session, '[data-action-id="auth.station-continue"]', timeout=20,
                ))
                view = wait(
                    session, '[data-ui-surface="auth"][data-view="signin"],'
                    '[data-ui-surface="auth"][data-view="accounts"]', timeout=30,
                ).get_attribute("data-view")
        if view == "accounts":
            session.semantic_click(wait(
                session, '[data-action-id="auth.other-account"]', timeout=20,
            ))
        wait(session, '[data-ui-surface="auth"][data-view="signin"]', timeout=30)
        session.semantic_click(wait(
            session, '[data-action-id="segment.email"]', timeout=20,
        ))
        for field, value in (("email", account), ("password", password)):
            session.semantic_replace_text(wait(
                session, f'[data-auth-focus="{field}"]', timeout=20,
            ), value)
        session.semantic_click(wait(
            session, '[data-action-id="auth.submit"]', timeout=20,
        ))
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            view = session.execute_script(
                "return document.querySelector('[data-ui-surface=auth]')?.dataset.view"
            )
            if view in {"set-pin", "relink-pin", "pin"}:
                return view
            if session.find_elements('[data-action-id="primary-nav.settings"]'):
                return "ready"
            time.sleep(0.05)
        raise GateError("Password submission did not reach a PIN decision or ready shell")

    def _auth_layout_evidence(self, session: TauriSession) -> dict[str, Any]:
        return self._mapping(session.execute_script("""
const surface = document.querySelector('[data-ui-surface="auth"]');
if (!surface) return {};
const rect = node => {
  if (!node) return null;
  const r = node.getBoundingClientRect(), s = getComputedStyle(node);
  return { top:r.top, left:r.left, right:r.right, bottom:r.bottom,
    width:r.width, height:r.height, centerX:r.x+r.width/2, centerY:r.y+r.height/2,
    fontSize:s.fontSize, radius:s.borderRadius, border:s.borderWidth, shadow:s.boxShadow };
};
const logo = surface.querySelector('.ptc-auth-brand-logo');
const contour = document.createElement('span');
contour.style.filter = 'drop-shadow(0 0 1px var(--pt-borderStrong))';
surface.append(contour);
const tokenContour = getComputedStyle(contour).filter;
contour.remove();
return {
  view:surface.dataset.view, surface:rect(surface), logo:rect(logo),
  logoLoaded:!!logo?.complete && logo?.naturalWidth > 0,
  logoSrc:logo?.src, logoAlt:logo?.alt,
  logoFit:logo ? getComputedStyle(logo).objectFit : null,
  logoFilter:logo ? getComputedStyle(logo).filter : null, tokenContour,
  tokenRadius:getComputedStyle(surface).getPropertyValue('--pt-radius-xl').trim(),
  language:rect(surface.querySelector('[data-action-id="auth.language"]')),
  station:rect(surface.querySelector('[data-action-id="auth.stations"]')),
  back:rect(surface.querySelector('[data-action-id="auth.back"]')),
  footer:rect(surface.querySelector('.ptc-auth-footer')),
  horizontalOverflow:surface.scrollWidth > surface.clientWidth,
};
"""), "native auth layout")

    @staticmethod
    def _start_auth_anchor_samples(session: TauriSession) -> None:
        session.execute_script("""
const observation = { samples: [], running: true, frame: 0 };
window.__ptAuthAnchorObservation = observation;
const sample = () => {
  const logo = document.querySelector('.ptc-auth-brand-logo');
  if (logo) {
    const r = logo.getBoundingClientRect();
    observation.samples.push({x:r.x, y:r.y, width:r.width, height:r.height,
      viewportWidth:innerWidth, viewportHeight:innerHeight});
  } else {
    observation.samples.push({missingLogo:true});
  }
  if (observation.running && observation.samples.length < 120)
    observation.frame = requestAnimationFrame(sample);
};
sample();
""")

    @staticmethod
    def _finish_auth_anchor_samples(session: TauriSession) -> list[dict[str, object]]:
        return session.execute_async_script("""
const done = arguments[arguments.length - 1];
requestAnimationFrame(() => requestAnimationFrame(() => {
  const observation = window.__ptAuthAnchorObservation;
  observation.running = false;
  cancelAnimationFrame(observation.frame);
  const logo = document.querySelector('.ptc-auth-brand-logo');
  if (logo) {
    const r = logo.getBoundingClientRect();
    observation.samples.push({x:r.x, y:r.y, width:r.width, height:r.height,
      viewportWidth:innerWidth, viewportHeight:innerHeight});
  } else {
    observation.samples.push({missingLogo:true});
  }
  delete window.__ptAuthAnchorObservation;
  done(observation.samples);
}));
""")

    def _verify_account_and_method_anchor(self, session: TauriSession) -> None:
        evidence = {"accounts": self._auth_layout_evidence(session)}
        self._start_auth_anchor_samples(session)
        session.semantic_click(self._wait_for_displayed(
            session, '[data-action-id="auth.other-account"]', timeout=20,
        ))
        self._wait_for_displayed(
            session, '[data-ui-surface="auth"][data-view="signin"]', timeout=20,
        )
        samples = {"accounts-to-signin": self._finish_auth_anchor_samples(session)}
        for mode in ("quick", "email", "quick"):
            self._start_auth_anchor_samples(session)
            session.semantic_click(self._wait_for_displayed(
                session, f'[data-action-id="segment.{mode}"]', timeout=20,
            ))
            self._wait_for_displayed(
                session, f'.ptc-auth-method-panel[data-active="true"]'
                f'{" .ptc-auth-provider-list" if mode == "quick" else " .ptc-auth-form"}',
                timeout=20,
            )
            samples[f"method-{mode}-{len(samples)}"] = self._finish_auth_anchor_samples(session)
            evidence[f"method-{mode}"] = self._auth_layout_evidence(session)
        self._start_auth_anchor_samples(session)
        session.execute_script("""
const scroll = document.querySelector('.ptc-auth-scroll');
scroll.scrollTop = scroll.scrollHeight;
""")
        samples["internal-scroll"] = self._finish_auth_anchor_samples(session)
        session.execute_script("document.querySelector('.ptc-auth-scroll').scrollTop = 0")
        self.report.runtime["authAnchor"] = {"layouts": evidence, "paintSamples": samples}
        self.assert_condition(
            "auth_anchor_survives_account_and_method_changes",
            all(auth_surface_geometry_matches_contract(row) for row in evidence.values())
            and all(auth_anchor_samples_match_contract(rows) for rows in samples.values())
            and auth_anchor_samples_match_contract([
                {"x": row["logo"]["left"], "y": row["logo"]["top"],
                 "width": row["logo"]["width"], "height": row["logo"]["height"],
                 "viewportWidth": row["surface"]["width"], "viewportHeight": row["surface"]["height"]}
                for row in evidence.values()
            ]),
            json.dumps(self.report.runtime["authAnchor"], sort_keys=True),
        )
        self.save_screenshot(session, "desktop-auth-stable-anchor")

    def _verify_auth_layout_and_back(self, session: TauriSession) -> None:
        evidence = {"initial": self._auth_layout_evidence(session)}
        if evidence["initial"].get("view") == "station-add":
            services = self._mapping(self.manifest.get("services"), "runtime services")
            station = self._mapping(services.get("station"), "verified Station service")
            station_url = str(station.get("endpoint") or "")
            parsed = urlparse(station_url)
            if parsed.scheme not in {"http", "https"} or parsed.hostname in {None, "localhost", "127.0.0.1", "::1"}:
                raise GateError("First-run auth requires the verified remote Station endpoint")
            session.semantic_replace_text(self._wait_for_displayed(
                session, '[data-auth-focus="address"]', timeout=20,
            ), station_url)
            for action, view in (
                ("check-station", "station-preview"),
                ("add-confirm", "station-added"),
                ("station-continue", "signin"),
            ):
                session.semantic_click(self._wait_for_displayed(
                    session, f'[data-action-id="auth.{action}"]', timeout=20,
                ))
                self._wait_for_displayed(session, f'[data-ui-surface="auth"][data-view="{view}"]', timeout=30)
                evidence[f"first-{view}"] = self._auth_layout_evidence(session)
        initial_view = self._auth_layout_evidence(session).get("view")
        if initial_view not in {"signin", "accounts"}:
            raise GateError(f"Unexpected configured login surface: {initial_view}")
        for action, view in (("stations", "stations"), ("add-station", "station-add")):
            session.semantic_click(self._wait_for_displayed(
                session, f'[data-action-id="auth.{action}"]', timeout=20,
            ))
            self._wait_for_displayed(session, f'[data-ui-surface="auth"][data-view="{view}"]', timeout=20)
            evidence[view] = self._auth_layout_evidence(session)
        self.save_screenshot(session, "desktop-auth-station-layout")
        for view in ("stations", initial_view):
            session.semantic_click(self._wait_for_displayed(
                session, '[data-action-id="auth.back"]', timeout=20,
            ))
            self._wait_for_displayed(session, f'[data-ui-surface="auth"][data-view="{view}"]', timeout=20)
        evidence["returned"] = self._auth_layout_evidence(session)
        self.report.runtime["authLayout"] = evidence
        self.assert_condition(
            "auth_logo_and_controls_match_layout_contract",
            all(auth_surface_geometry_matches_contract(row) for row in evidence.values()),
            json.dumps(evidence, sort_keys=True),
        )
        self.assert_condition(
            "auth_back_restores_login_from_station_management",
            evidence["stations"]["back"] is not None
            and evidence["station-add"]["back"] is not None
            and evidence["returned"].get("view") == initial_view,
            json.dumps({"origin": initial_view, "returned": evidence["returned"].get("view")}, sort_keys=True),
        )

    def _find_people_scope_evidence(
        self,
        session: TauriSession,
    ) -> dict[str, Any]:
        session.find_element(
            CHAT_NAV_SELECTOR,
            timeout=20,
        ).click()
        self._wait_for_displayed(
            session,
            "[data-chat-new-menu]",
            timeout=20,
        ).click()
        self._wait_for_displayed(
            session,
            '[role="menuitem"][data-action-id="find-people"]',
            timeout=10,
        ).click()
        self._wait_for_displayed(
            session,
            "[data-chat-find-people]",
            timeout=20,
        )

        all_scope = self._wait_for_displayed_with_text(
            session,
            '[data-chat-find-people-scope="all"]',
            "All",
            timeout=20,
        )
        federation = self._wait_for_displayed_with_text(
            session,
            '[data-chat-find-people-scope="federation"]',
            "Federation: local",
            timeout=20,
        )
        federation_aria = str(federation.get_attribute("aria-label") or "").strip()
        federation_tooltip = self._hover_tooltip(
            session,
            federation,
            federation_aria,
            timeout=10,
        )
        federation.click()
        return {
            "all": {
                "label": all_scope.text.strip(),
            },
            "federation": {
                "name": "local",
                "label": federation.text.strip(),
                "ariaLabel": federation_aria,
                "tooltip": federation_tooltip,
            },
            "memberStationSelectorCount": len(
                session.find_elements(
                    '[data-chat-find-people-scope="station"]'
                )
            ),
        }

    @staticmethod
    def _wait_for_displayed_with_text(
        session: TauriSession,
        selector: str,
        expected_text: str,
        *,
        timeout: float,
    ) -> Any:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for element in session.find_elements(selector):
                if element.is_displayed() and element.text.strip() == expected_text:
                    return element
            time.sleep(0.1)
        raise GateError(
            "Desktop OAuth element did not become visible with expected text: "
            f"{selector}={expected_text!r}"
        )

    def _hover_tooltip(
        self,
        session: TauriSession,
        element: Any,
        expected_text: str,
        *,
        timeout: float,
    ) -> str:
        if not expected_text:
            raise GateError("Find People scope aria-label is empty")
        process_id = session.process_id
        if process_id is None:
            raise GateError("Find People tooltip proof has no native process")
        if (
            self.runtime_binding.input_mode
            is NativeInputMode.SEMANTIC_NON_INTRUSIVE
        ):
            session.semantic_hover(element)
            return self._wait_for_tooltip_text(
                session,
                element,
                expected_text,
                timeout=timeout,
            )
        if not bool(session.execute_script("return document.hasFocus()")):
            cooperatively_activated = self.runtime_binding.request_cooperative_activation(
                session,
                (session,),
            )
            if not cooperatively_activated:
                self.runtime_binding.native_adapter.activate_process(process_id)
            focus_deadline = time.monotonic() + 5
            while time.monotonic() < focus_deadline:
                if bool(session.execute_script("return document.hasFocus()")):
                    break
                time.sleep(0.05)
            else:
                raise GateError(
                    "Find People tooltip proof could not focus the native "
                    "Desktop document"
                )
        element_center = self._mapping(
            session.execute_script(
                """
                const rect = arguments[0].getBoundingClientRect();
                return {
                  x: rect.left + rect.width / 2,
                  y: rect.top + rect.height / 2,
                };
                """,
                element,
            ),
            "Find People scope element center",
        )
        content_origin = self.runtime_binding.native_adapter.content_origin(
            process_id
        )
        if content_origin is None:
            window = session.driver.get_window_rect()
            viewport = self._mapping(
                session.execute_script(
                    "return { width: innerWidth, height: innerHeight };"
                ),
                "Desktop viewport",
            )
            scale = float(
                session.execute_script("return window.devicePixelRatio || 1")
            )
            if scale <= 0:
                raise GateError(f"Desktop window scale is invalid: {scale}")
            window_left = float(window["x"]) / scale
            window_top = float(window["y"]) / scale
            window_width = float(window["width"]) / scale
            window_height = float(window["height"]) / scale
            content_origin = (
                window_left
                + max(0.0, (window_width - float(viewport["width"])) / 2),
                window_top
                + max(0.0, window_height - float(viewport["height"])),
            )
        self.runtime_binding.native_adapter.post_mouse(
            (MouseAction.MOVE,),
            (content_origin[0] + 2.0, content_origin[1] + 2.0),
        )
        time.sleep(0.1)
        self.runtime_binding.native_adapter.post_mouse(
            (MouseAction.MOVE,),
            (
                content_origin[0] + float(element_center["x"]),
                content_origin[1] + float(element_center["y"]),
            ),
        )
        return self._wait_for_tooltip_text(
            session,
            element,
            expected_text,
            timeout=timeout,
        )

    def _wait_for_tooltip_text(
        self,
        session: TauriSession,
        element: Any,
        expected_text: str,
        *,
        timeout: float,
    ) -> str:
        deadline = time.monotonic() + timeout
        latest_render_states: list[dict[str, Any]] = []
        while time.monotonic() < deadline:
            latest_render_states = []
            for tooltip in session.find_elements('[role="tooltip"]'):
                tooltip_text = tooltip.text.strip()
                if tooltip_text != expected_text:
                    continue
                render_state = self._element_render_state(
                    session,
                    element,
                    tooltip,
                )
                latest_render_states.append(render_state)
                if render_state.get("visible") is True:
                    return tooltip_text
            time.sleep(0.1)
        raise GateError(
            "Find People scope tooltip did not become visible with expected text: "
            f"{expected_text!r}; render states: "
            f"{json.dumps(latest_render_states, sort_keys=True)}"
        )

    @staticmethod
    def _element_render_state(
        session: TauriSession,
        trigger: Any,
        element: Any,
    ) -> dict[str, Any]:
        state = session.execute_script(
                """
                const trigger = arguments[0];
                const tooltip = arguments[1];
                const describedBy = (trigger.getAttribute('aria-describedby') || '')
                  .split(/\\s+/)
                  .filter(Boolean);
                const rect = tooltip.getBoundingClientRect();
                let effectiveOpacity = 1;
                const ancestors = [];
                let stylesVisible = true;
                for (
                  let current = tooltip;
                  current instanceof Element;
                  current = current.parentElement
                ) {
                  const style = getComputedStyle(current);
                  ancestors.push({
                    tag: current.tagName,
                    id: current.id || '',
                    className: String(current.className || ''),
                    display: style.display,
                    visibility: style.visibility,
                    opacity: style.opacity,
                  });
                  if (style.display === 'none' || style.visibility === 'hidden') {
                    stylesVisible = false;
                  }
                  effectiveOpacity *= Number.parseFloat(style.opacity || '1');
                  if (current === document.body) break;
                }
                const associated = Boolean(
                  tooltip.id && describedBy.includes(tooltip.id)
                );
                const visible = Boolean(
                  associated
                  &&
                  rect.width > 0
                  && rect.height > 0
                  && stylesVisible
                  && effectiveOpacity >= 0.99
                );
                return {
                  ancestors,
                  associated,
                  describedBy,
                  effectiveOpacity,
                  rect: {
                    height: rect.height,
                    width: rect.width,
                  },
                  tooltipId: tooltip.id || '',
                  visible,
                };
                """,
                trigger,
                element,
            )
        if not isinstance(state, Mapping):
            return {"visible": False, "error": "render state is not an object"}
        return dict(state)

    @staticmethod
    def _element_is_visibly_rendered(
        session: TauriSession,
        trigger: Any,
        element: Any,
    ) -> bool:
        return DesktopOAuthNativeGate._element_render_state(
            session,
            trigger,
            element,
        ).get("visible") is True

    def _source_identity(self) -> dict[str, Any]:
        source = self._mapping(self.manifest.get("source"), "runtime source")
        services = self._mapping(
            self.manifest.get("services"),
            "runtime services",
        )
        station = self._mapping(services.get("station"), "Station attestation")
        runtime_cell = self.runtime_binding.runtime_identity()
        binary = self.runtime_binding.binary_identity()
        leased_cell = self.runtime_cell_manifest
        cell_source = self._mapping(
            runtime_cell.get("source"),
            "runtime-cell source",
        )
        leased_cell_source = self._mapping(
            leased_cell.get("source"),
            "leased runtime-cell source",
        )
        source_commit = str(source.get("commit") or "")
        binary_sha256 = str(binary.get("sha256") or "")
        verified = (
            self.manifest.get("state") == "FIXTURE_READY"
            and self.manifest.get("gateId") == self.gate_id
            and source.get("workspaceDigest") == "clean"
            and station.get("workspaceDigest") == "clean"
            and station.get("liveCommit") == source_commit
            and runtime_cell.get("cellId") == "desktop-macos-native"
            and runtime_cell.get("gateId") == self.gate_id
            and runtime_cell.get("state") == "LEASED"
            and leased_cell.get("cellId") == "desktop-macos-native"
            and leased_cell.get("gateId") == self.gate_id
            and leased_cell.get("state") == "LEASED"
            and cell_source.get("commit") == source_commit
            and cell_source.get("workspaceDigest") == "clean"
            and leased_cell_source.get("commit") == source_commit
            and leased_cell_source.get("workspaceDigest") == "clean"
            and binary.get("sourceCommit") == source_commit
            and re.fullmatch(r"[0-9a-f]{64}", binary_sha256) is not None
            and cell_source.get("binarySha256") == binary_sha256
            and leased_cell_source.get("binarySha256") == binary_sha256
        )
        return {
            "orchestrator": source,
            "station": station,
            "runtimeCell": runtime_cell,
            "leasedRuntimeCell": leased_cell,
            "binary": binary,
            "verified": verified,
        }

    @staticmethod
    def _oauth_start_evidence(
        provider_id: str,
        auth_url: str,
        session_id: str,
    ) -> dict[str, Any]:
        parsed_url = urlparse(auth_url)
        return_to = parse_qs(parsed_url.query).get("return_to", [""])[0]
        parsed_callback = urlparse(return_to)
        return {
            "provider": provider_id,
            "transport": "resolved",
            "authorizationOrigin": (
                f"{parsed_url.scheme}://{parsed_url.netloc}"
                if parsed_url.scheme and parsed_url.netloc
                else ""
            ),
            "hasAuthorizationUrl": parsed_url.scheme in {"http", "https"},
            "hasLoopbackSession": session_id.startswith("lp-"),
            "hasLoopbackCallback": (
                parsed_callback.scheme == "http"
                and parsed_callback.hostname in {"127.0.0.1", "localhost", "::1"}
                and parse_qs(parsed_callback.query).get("session_id") == [session_id]
            ),
            "callbackUrl": return_to,
            "sessionId": session_id,
        }

    @staticmethod
    def _start_oauth(
        session: TauriSession,
        provider_id: str,
    ) -> dict[str, Any]:
        raw = session.execute_async_script(OAUTH_START_SCRIPT, provider_id)
        if not isinstance(raw, Mapping) or raw.get("transport") != "resolved":
            raise GateError(
                f"{provider_id} OAuth start failed before authentication: "
                f"{json.dumps(raw, sort_keys=True)}"
            )
        result = raw.get("value")
        if not isinstance(result, Mapping) or result.get("ok") is not True:
            raise GateError(
                f"{provider_id} OAuth start was rejected before authentication: "
                f"{json.dumps(result, sort_keys=True)}"
            )
        data = result.get("data")
        status_raw = data.get("status") if isinstance(data, Mapping) else None
        if not isinstance(status_raw, str):
            raise GateError(f"{provider_id} OAuth start omitted status")
        try:
            status = json.loads(status_raw)
        except json.JSONDecodeError as error:
            raise GateError(
                f"{provider_id} OAuth start returned invalid status JSON"
            ) from error
        return DesktopOAuthNativeGate._oauth_start_evidence(
            provider_id,
            str(status.get("auth_url") or ""),
            str(status.get("session_id") or ""),
        )

    @staticmethod
    def _start_oauth_via_product(
        session: TauriSession,
        provider_id: str,
    ) -> dict[str, Any]:
        start = DesktopOAuthNativeGate._mapping(
            call_async_harness(
                session,
                "beginOAuthLogin",
                {"providerId": provider_id},
                namespace="stationAccess",
                script_timeout=15,
            ),
            "Desktop product OAuth start",
        )
        return DesktopOAuthNativeGate._oauth_start_evidence(
            provider_id,
            str(start.get("authUrl") or ""),
            str(start.get("sessionId") or ""),
        )

    @staticmethod
    def _callback_fields(
        callback_url: str,
        *,
        provider_id: str,
        provider_user_id: str,
        email: str,
        timestamp: str,
    ) -> dict[str, str]:
        parsed = urlparse(callback_url)
        query = parse_qs(parsed.query, keep_blank_values=True)
        receiver_id = query.get("session_id", [""])[-1]
        purpose = query.get("purpose", [""])[-1]
        receiver_challenge = query.get("receiver_challenge", [""])[-1]
        if (
            not receiver_id
            or purpose not in {"account_login", "connector_link"}
            or not receiver_challenge
        ):
            raise GateError(
                "OAuth loopback callback omitted canonical receiver fields"
            )
        assertion_id = hashlib.sha256(
            (
                "acceptance-oauth-bridge\0"
                f"{receiver_id}\0{provider_id}\0"
                f"{provider_user_id}\0{timestamp}"
            ).encode("utf-8")
        ).hexdigest()
        return {
            "assertion_id": assertion_id,
            "avatar_url": OAUTH_AVATAR_URL,
            "bridge_version": "v1",
            "display_name": "OAuth Acceptance",
            "email": email,
            "email_verified": "true",
            "provider": provider_id,
            "provider_user_id": provider_user_id,
            "purpose": purpose,
            "receiver_challenge": receiver_challenge,
            "receiver_id": receiver_id,
            "site_id": "default",
            "ts": timestamp,
            "username": "oauthacceptance",
        }

    @classmethod
    def _build_callback_url(
        cls,
        callback_url: str,
        *,
        provider_id: str,
        provider_user_id: str,
        email: str,
        timestamp: str,
        signature: str | None,
    ) -> str:
        parsed = urlparse(callback_url)
        query = {
            key: values[-1]
            for key, values in parse_qs(parsed.query, keep_blank_values=True).items()
            if values
        }
        query.update(
            cls._callback_fields(
                callback_url,
                provider_id=provider_id,
                provider_user_id=provider_user_id,
                email=email,
                timestamp=timestamp,
            )
        )
        if signature is None:
            query.pop("sig", None)
        else:
            query["sig"] = signature
        return urlunparse(parsed._replace(query=urlencode(query)))

    @classmethod
    def _send_callback(
        cls,
        callback_url: str,
        *,
        provider_id: str,
        provider_user_id: str,
        email: str,
        signature: str | None,
        timestamp: str | None = None,
    ) -> dict[str, Any]:
        timestamp = timestamp or datetime.now(timezone.utc).isoformat(
            timespec="seconds"
        ).replace("+00:00", "Z")
        target = cls._build_callback_url(
            callback_url,
            provider_id=provider_id,
            provider_user_id=provider_user_id,
            email=email,
            timestamp=timestamp,
            signature=signature,
        )
        try:
            opener = build_opener(ProxyHandler({}))
            with opener.open(target, timeout=15) as response:
                response.read()
                status_code = int(response.status)
        except OSError as error:
            raise GateError(f"OAuth loopback callback failed: {error}") from error
        return {
            "provider": provider_id,
            "statusCode": status_code,
        }

    @staticmethod
    def _invoke_status(
        session: TauriSession,
        script: str,
        *args: str,
        label: str,
    ) -> dict[str, Any]:
        raw = session.execute_async_script(script, *args)
        if not isinstance(raw, Mapping) or raw.get("transport") != "resolved":
            raise GateError(f"{label} transport failed: {json.dumps(raw, sort_keys=True)}")
        result = raw.get("value")
        if not isinstance(result, Mapping) or result.get("ok") is not True:
            raise GateError(f"{label} failed: {json.dumps(result, sort_keys=True)}")
        data = result.get("data")
        status_raw = data.get("status") if isinstance(data, Mapping) else None
        if not isinstance(status_raw, str):
            raise GateError(f"{label} omitted status")
        try:
            return DesktopOAuthNativeGate._mapping(
                json.loads(status_raw),
                f"{label} status",
            )
        except json.JSONDecodeError as error:
            raise GateError(f"{label} returned invalid status JSON") from error

    @classmethod
    def _poll_oauth_terminal(
        cls,
        session: TauriSession,
        session_id: str,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + 20
        latest: dict[str, Any] = {}
        while time.monotonic() < deadline:
            latest = cls._invoke_status(
                session,
                OAUTH_POLL_SCRIPT,
                session_id,
                label="OAuth callback poll",
            )
            if latest.get("completed") is True:
                return {
                    "completed": True,
                    "status": str(latest.get("status") or ""),
                    "error": str(latest.get("error") or ""),
                }
            time.sleep(0.1)
        raise GateError(
            f"OAuth callback did not complete: {json.dumps(latest, sort_keys=True)}"
        )

    def _sign_callback(
        self,
        *,
        callback_url: str,
        provider_id: str,
        provider_user_id: str,
        email: str,
    ) -> dict[str, str]:
        timestamp = datetime.now(timezone.utc).isoformat(
            timespec="seconds"
        ).replace("+00:00", "Z")
        response = self.capability_client.invoke(
            SIGNER_CAPABILITY_ID,
            SIGN_OPERATION,
            {
                "fields": self._callback_fields(
                    callback_url,
                    provider_id=provider_id,
                    provider_user_id=provider_user_id,
                    email=email,
                    timestamp=timestamp,
                ),
            },
            timeout_seconds=10,
        )
        signature = str(response.get("signature") or "")
        if (
            response.get("algorithm") != "HMAC-SHA256"
            or re.fullmatch(r"[0-9a-f]{64}", signature) is None
        ):
            raise GateError("OAuth bridge signer returned an invalid signature")
        return {"timestamp": timestamp, "signature": signature}

    @staticmethod
    def _complete_oauth_failure_via_product(
        session: TauriSession,
        provider_id: str,
    ) -> dict[str, Any]:
        try:
            call_async_harness(
                session,
                "completeOAuthLogin",
                {"providerId": provider_id},
                namespace="stationAccess",
                script_timeout=45,
            )
        except GateError as error:
            return {"rejected": True, "error": str(error)}
        raise GateError("Desktop OAuth failure unexpectedly completed")

    @staticmethod
    def _complete_oauth_via_product(
        session: TauriSession,
        provider_id: str,
    ) -> dict[str, Any]:
        return DesktopOAuthNativeGate._mapping(
            call_async_harness(
                session,
                "completeOAuthLogin",
                {"providerId": provider_id},
                namespace="stationAccess",
                script_timeout=45,
            ),
            "Desktop completed OAuth identity",
        )

    @staticmethod
    def _cancel_oauth(
        session: TauriSession,
        session_id: str,
    ) -> dict[str, Any]:
        raw = session.execute_async_script(OAUTH_CANCEL_SCRIPT, session_id)
        if not isinstance(raw, Mapping) or raw.get("transport") != "resolved":
            raise GateError(
                "OAuth cancellation failed before authentication: "
                f"{json.dumps(raw, sort_keys=True)}"
            )
        result = raw.get("value")
        if not isinstance(result, Mapping) or result.get("ok") is not True:
            raise GateError(
                "OAuth cancellation was rejected before authentication: "
                f"{json.dumps(result, sort_keys=True)}"
            )
        data = result.get("data")
        status_raw = data.get("status") if isinstance(data, Mapping) else None
        if not isinstance(status_raw, str):
            raise GateError("OAuth cancellation omitted status")
        try:
            status = json.loads(status_raw)
        except json.JSONDecodeError as error:
            raise GateError("OAuth cancellation returned invalid status JSON") from error
        status_value = str(status.get("status") or "")
        return {
            "transport": "resolved",
            "cancelled": status_value == "cancelled",
            "status": status_value,
        }

    @staticmethod
    def _mapping(value: object, label: str) -> dict[str, Any]:
        if not isinstance(value, Mapping):
            raise GateError(f"{label} must be an object")
        return dict(value)


def main() -> int:
    capability_client = EphemeralGateClient.from_environment()
    if capability_client is None:
        raise GateError("Desktop OAuth bridge signer capability is required")
    with capability_client:
        return DesktopOAuthNativeGate(capability_client).execute()


if __name__ == "__main__":
    raise SystemExit(main())
