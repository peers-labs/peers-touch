"""Attach-only account Settings actions; runtime restart stays with the caller."""
from __future__ import annotations

import uuid
import json
import sys
from collections.abc import Callable
from typing import Any

from selenium.webdriver.support.ui import WebDriverWait
from tooling.acceptance.core import GateError


def read_account_profile(session: Any) -> dict[str, Any]:
    result = session.execute_async_script("""
      const done=arguments[arguments.length-1];
      window.__TAURI_INTERNALS__.invoke('profile_get').then(done,
        ()=>done({ok:false}));
    """)
    if not isinstance(result, dict) or result.get("ok") is not True:
        raise GateError("account Settings owner readback failed")
    data = result.get("data")
    try:
        profile = json.loads(data["status"]) if isinstance(data, dict) else None
    except (KeyError, TypeError, ValueError) as error:
        raise GateError("account Settings owner returned invalid profile data") from error
    if not isinstance(profile, dict) or not isinstance(profile.get("profile_revision"), int):
        raise GateError("account Settings owner returned no revisioned profile")
    return profile


def verify_account_settings(
    session: Any,
    capture: Callable[[str], Any],
    restart: Callable[[], tuple[Any, dict[str, Any]]],
    *,
    peer_readback: Callable[[], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Require real controls, Station readback, remount and full process restart.

    This covers display name and Bio only. It cannot stand in for notification,
    privacy, local personalization or permission denial. Cross-device proof
    requires the caller's same-actor owner readback and visible field oracle.
    Restart returns the caller-owned successor session, never creates a runtime.
    """
    original = read_account_profile(session)
    identity = (original.get("id"), original.get("home_station_peer_id"))
    if not all(identity):
        raise GateError("account Settings owner identity is incomplete")
    fields = {"display_name": "settings.account.display-name", "note": "settings.account.bio"}
    marker = uuid.uuid4().hex[:12]
    changed = {"display_name": f"Settings {marker}", "note": f"Bio {marker}"}
    evidence: dict[str, Any] = {"assertions": {}, "screenshots": [],
                                "inputMode": "semantic-nonintrusive"}

    def verify_peer(values: dict[str, str], revision: int) -> None:
        if peer_readback is None:
            return
        network = original.get("peers_touch")
        actor = original["id"] if str(original["id"]).startswith("ptid:") else (
            network.get("network_id") if isinstance(network, dict) else None)
        if not actor:
            raise GateError("account Settings canonical actor is unavailable for peer readback")

        def converged(_: Any) -> bool:
            peer = peer_readback()
            if not isinstance(peer, dict) or peer.get("actorPtid") != actor:
                raise GateError("account Settings peer has a different actor")
            try:
                peer_revision = int(peer["profileRevision"])
            except (KeyError, TypeError, ValueError) as error:
                raise GateError("account Settings peer returned no revision") from error
            return (peer_revision >= revision and peer.get("visible") is True
                    and peer.get("displayName") == values["display_name"]
                    and peer.get("note") == values["note"])

        WebDriverWait(session.driver, 30, poll_frequency=0.5).until(
            converged, "account Settings did not converge to visible peer fields")

    def open_account() -> None:
        for selector in (
            '[data-action-id="primary-nav.settings"]',
            '[data-settings-group="general"]',
            '[data-settings-section="account"]',
        ):
            session.semantic_click(session.find_element(selector, 15))
        WebDriverWait(session.driver, 15).until(lambda _: session.execute_script(
            "return !!document.querySelector('[data-action-id=\"settings.account.bio\"]')"))

    def displayed(values: dict[str, str]) -> bool:
        return all(session.execute_script("""
          return document.querySelector(`[data-action-id="${arguments[0]}"]`)?.value === arguments[1];
        """, fields[key], value) for key, value in values.items())

    def edit_and_read(values: dict[str, str]) -> dict[str, Any]:
        if tuple(read_account_profile(session).get(key) for key in ("id", "home_station_peer_id")) != identity:
            raise GateError("account Settings identity changed before mutation")
        for key, value in values.items():
            session.semantic_replace_text(session.find_element(f'[data-action-id="{fields[key]}"]'), value)

            def saved(_: Any) -> dict[str, Any] | bool:
                profile = read_account_profile(session)
                if (profile.get("id"), profile.get("home_station_peer_id")) != identity:
                    raise GateError("account Settings identity changed during save")
                return profile if profile.get(key) == value else False

            WebDriverWait(session.driver, 20, poll_frequency=0.25).until(saved)
        profile = read_account_profile(session)
        if any(profile.get(key) != value for key, value in values.items()):
            raise GateError("account Settings fields did not persist together")
        if not displayed(values):
            raise GateError("account Settings control differs from saved owner value")
        return profile

    open_account()
    try:
        saved = edit_and_read(changed)
        if saved["profile_revision"] <= original["profile_revision"]:
            raise GateError("account Settings save did not advance owner revision")
        evidence["assertions"]["account_controls_save_to_station"] = True
        verify_peer(changed, saved["profile_revision"])
        evidence["screenshots"].append(capture("account-settings-saved"))
        if peer_readback is not None:
            evidence["assertions"]["account_controls_converge_to_visible_mobile"] = True
        # Leave the selected-only account section, then read it afresh.
        session.semantic_click(session.find_element('[data-settings-section="general"]'))
        open_account()
        WebDriverWait(session.driver, 15).until(lambda _: displayed(changed))
        evidence["assertions"]["account_controls_remount_from_owner"] = True
        before_pid = session.process_id
        session, replacement = restart()
        if (not isinstance(replacement, dict) or replacement.get("scope") != "process"
                or replacement.get("oldProcessId") != before_pid
                or replacement.get("newProcessId") != session.process_id
                or session.process_id in (None, before_pid)):
            raise GateError("account Settings requires a replaced native process")
        open_account()
        WebDriverWait(session.driver, 15).until(lambda _: displayed(changed))
        restarted = read_account_profile(session)
        if ((restarted.get("id"), restarted.get("home_station_peer_id")) != identity
                or any(restarted.get(key) != value for key, value in changed.items())
                or restarted["profile_revision"] < saved["profile_revision"]):
            raise GateError("account Settings reverted after native process restart")
        evidence["assertions"]["account_controls_survive_process_restart"] = True
        verify_peer(changed, restarted["profile_revision"])
        if peer_readback is not None:
            evidence["assertions"]["account_mobile_values_survive_desktop_restart"] = True
        evidence["restart"] = replacement
        evidence["screenshots"].append(capture("account-settings-restarted"))
        # Revisions are safe evidence; do not copy profile text or actor identity.
        evidence["revisions"] = {
            "before": original["profile_revision"], "saved": saved["profile_revision"],
            "restarted": restarted["profile_revision"],
        }
        return evidence
    finally:
        primary_error = sys.exc_info()[1]
        try:
            open_account()
            values = {key: str(original.get(key) or "") for key in fields}
            restored = edit_and_read(values)
            verify_peer(values, restored["profile_revision"])
            evidence["assertions"]["account_values_restored"] = True
        except Exception as error:
            if primary_error is None:
                raise
            primary_error.add_note(f"account Settings restoration also failed: {error}")
