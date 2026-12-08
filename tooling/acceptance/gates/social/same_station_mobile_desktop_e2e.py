"""Single-Station private Social on the existing Desktop/iOS native runtime."""

from __future__ import annotations

import time
from typing import Any

from tooling.acceptance.core import GateError, RuntimeReuseContract, SuiteRuntimeAction
from tooling.acceptance.core._paths import REPO_ROOT
from tooling.acceptance.core.evidence_store import current_run_directory
from tooling.acceptance.gates.chat.mixed_native_runtime import MixedNativeRuntime
from tooling.acceptance.gates.chat.native_support import cleanup_preserving_primary_failure
from tooling.acceptance.gates.mobile.simulator_harness_contract import SOCIAL_SAME_STATION_MIXED_GATE_ID
from tooling.acceptance.gates.mobile.simulator_runtime_binding import MobileSimulatorRuntimeBinding
from tooling.acceptance.gates.social.cross_station_mobile_desktop_e2e import Gate as MixedSocialGate
from tooling.acceptance.gates.social.cross_station_mobile_desktop_e2e import STEP_TIMEOUT
from tooling.development.secure_content.social_interaction_ui import SocialCommentUI


SCENARIO_IDS = (
    "desktop-publish-ios-receive",
    "ios-publish-desktop-receive",
    "bidirectional-comments",
    "bidirectional-reactions",
)
CLIENT_IDS = ("desktop-alice", "sim-ios-peer")


def require_same_station(runtime: MixedNativeRuntime) -> str:
    """Reject extra services or clients even if the two identities agree."""
    services = runtime.manifest.get("services")
    clients = runtime.manifest.get("clients")
    if (
        not isinstance(services, dict)
        or set(services) != {"station-primary"}
        or not isinstance(clients, list)
        or {row.get("id") for row in clients if isinstance(row, dict)} != set(CLIENT_IDS)
        or len(clients) != len(CLIENT_IDS)
    ):
        raise GateError("Same-Station Social requires one Station and exactly two native clients")
    desktop, mobile = (runtime.identities[client_id] for client_id in CLIENT_IDS)
    if desktop.station_service_id != "station-primary" or mobile.station_service_id != "station-primary":
        raise GateError("Same-Station Social clients must bind to station-primary")
    if desktop.ptid == mobile.ptid:
        raise GateError("Same-Station Social requires two distinct actors")
    return desktop.station_service_id


class Gate(MixedSocialGate):
    gate_id = SOCIAL_SAME_STATION_MIXED_GATE_ID
    phase = "Single-Station Desktop and iOS private Social"
    bom = ("social-private-same-station-mixed-native",)
    spec = (
        "docs/architecture/domains/social/core/product-definition.md",
        "tooling/acceptance/features/social-private-same-station-mixed-native.yaml",
    )
    runtime_reuse = RuntimeReuseContract.from_dict({
        "scope": "suite",
        "entryCheckId": SOCIAL_SAME_STATION_MIXED_GATE_ID,
        "scenarioIds": list(SCENARIO_IDS),
        "maxProvisioningRuns": 1,
        "maxClientLaunches": 2,
        "minWarmReuseRate": 0.75,
        "requireAttachOnlyScenarios": True,
        "requireReceiverVisibleProof": True,
        "allowClientReplacement": False,
    })

    def __init__(self, *, runtime: MixedNativeRuntime | None = None) -> None:
        if runtime is None:
            runtime = MixedNativeRuntime.from_environment(self.gate_id)
            runtime.mobile_binding = MobileSimulatorRuntimeBinding.from_environment(gate_id=self.gate_id)
        super().__init__(runtime=runtime)
        self.report.runtime["journey"] = "single-station-private-social"

    def run(self) -> dict[str, Any]:
        desktop_id, mobile_id = CLIENT_IDS
        evidence: dict[str, Any] = {}
        completed = False
        suite_report = None
        self.ledger.record(SuiteRuntimeAction.PROVISION, resource_id="chat-mixed-native:single-station")
        try:
            for client_id in CLIENT_IDS:
                self.runtime.start_client(client_id, window_slot=0, window_count=1)
                self.ledger.record(SuiteRuntimeAction.CLIENT_LAUNCH, resource_id=client_id)
                self.report.add_actor(self.runtime.actor_runtime(client_id))
            station_id = require_same_station(self.runtime)
            source = self.runtime.source_identity()
            self._prepare_desktop_private_keys(desktop_id)
            evidence["mobileBackupInventory"] = self._wait_for_mobile_private_prekeys(mobile_id)
            self._wait_for_mobile_social_projection(mobile_id)
            session = self.runtime.desktop_session(desktop_id)
            if session is None:
                raise GateError("Desktop Social interaction session is unavailable")
            ui = SocialCommentUI(session, "alice", current_run_directory(repo_root=REPO_ROOT) / "interactions")
            sample = time.time_ns()

            self._scenario_start(SCENARIO_IDS[0])
            desktop_text = f"single-station-desktop-{sample}"
            desktop_post = self.publish_desktop_via_ui(desktop_id, desktop_text, ui)
            read = self._wait_for_mobile_private_read(mobile_id, desktop_post, expected_state="CONTENT_READY")
            self._open_mobile_moments(mobile_id)
            self._wait_mobile_post_visible(mobile_id, desktop_post, desktop_text)
            self._assert_private_identity(read, post_id=desktop_post,
                author_ptid=self.runtime.identities[desktop_id].ptid, text=desktop_text)
            evidence["desktopToIos"] = self._capture_mobile(mobile_id, "single-station-desktop-to-ios")
            self.assert_condition("desktop_composer_ios_receiver", True)
            self._scenario_end(SCENARIO_IDS[0], ui_resource="desktop:composer-publish",
                receiver_resource="ios:canonical-post-visible", supporting_resource="ios:private-read")

            self._scenario_start(SCENARIO_IDS[1])
            mobile_text = f"single-station-ios-{sample}"
            mobile_post = self._publish_mobile_private_text_via_ui(mobile_id, mobile_text)
            read = self._wait_for_desktop_private_read(desktop_id, mobile_post, expected_state="CONTENT_READY")
            self._open_desktop_moments(desktop_id)
            self._wait_desktop_text_visible(desktop_id, mobile_text)
            ui.open_thread(mobile_post)
            self._wait_desktop_feed_identity(desktop_id, {
                mobile_post: self._fixture_display_name(mobile_id),
            })
            self._assert_private_identity(read, post_id=mobile_post,
                author_ptid=self.runtime.identities[mobile_id].ptid, text=mobile_text, hashed=True)
            evidence["iosToDesktop"] = self.capture_desktop(desktop_id, "single-station-ios-to-desktop")
            self.assert_condition("ios_composer_desktop_receiver", True)
            self._scenario_end(SCENARIO_IDS[1], ui_resource="ios:composer-publish",
                receiver_resource="desktop:canonical-post-visible", supporting_resource="desktop:private-read")

            self._scenario_start(SCENARIO_IDS[2])
            mobile_comment = f"single-station-ios-comment-{sample}"
            self._submit_mobile_comment_via_ui(mobile_id, desktop_post, mobile_comment)
            desktop_rows = self._wait_for_desktop_comment(desktop_id, desktop_post, mobile_comment)
            ui.open_thread(desktop_post)
            visible_comment_id = ui.attribute(
                ui.row(desktop_post, mobile_comment, 0), "data-comment-id", "received iOS comment",
            )
            desktop_row_id = self._private_comment_id(
                desktop_rows, mobile_comment, visible_comment_id=visible_comment_id,
            )
            self.assert_condition("ios_comment_desktop_receiver",
                visible_comment_id == desktop_row_id)
            desktop_comment = f"single-station-desktop-comment-{sample}"
            desktop_comment_id = ui.submit(mobile_post, desktop_comment)
            mobile_rows = self._wait_for_mobile_comment(mobile_id, mobile_post, desktop_comment)
            self._open_mobile_thread(mobile_id, mobile_post)
            mobile_token = self._selector_token(mobile_post, "Post")
            comment_token = self._selector_token(desktop_comment_id, "Comment")
            selector = f'[data-post-id="{mobile_token}"] [data-comment-id="{comment_token}"]'
            painted = self._capture_mobile_interaction(mobile_id, selector, "received-desktop-comment")
            text_visible = self.runtime.wait_until(
                lambda: self._mobile_observe(mobile_id, selector, expected_text=desktop_comment),
                "iOS receives Desktop comment text", timeout_seconds=STEP_TIMEOUT,
            )
            self.assert_condition("desktop_comment_ios_receiver",
                self._private_comment_id(mobile_rows, desktop_comment) == desktop_comment_id
                and painted.get("visible") is True and text_visible.get("matched") is True)
            evidence["commentsDesktop"] = self.capture_desktop(desktop_id, "single-station-comments-desktop")
            evidence["commentsIos"] = self._capture_mobile(mobile_id, "single-station-comments-ios")
            self._scenario_end(SCENARIO_IDS[2], ui_resource="desktop+ios:comment-submit",
                receiver_resource="desktop+ios:canonical-comments-visible", supporting_resource="native:comments-read")

            self._scenario_start(SCENARIO_IDS[3])
            self._react_mobile_via_ui(mobile_id, desktop_post)
            self._wait_for_mobile_reaction(mobile_id, desktop_post)
            self._mobile_click(mobile_id,
                f'[data-post-id="{self._selector_token(desktop_post, "Post")}"] '
                '[data-acceptance-id="social-reaction-trigger"]',
                "close Mobile reaction picker")
            self._wait_for_desktop_reaction(desktop_id, desktop_post)
            self._open_desktop_moments(desktop_id)
            desktop_token = ui.post_selector(desktop_post)
            ui.open_thread(desktop_post)
            chip = f'{desktop_token} [data-acceptance-id="social-reaction-chip-1"]'
            self.assert_condition("ios_reaction_desktop_receiver",
                ui.attribute(chip, "data-reaction-count", "received iOS thumbs-up") == "1")
            mobile_selector = ui.post_selector(mobile_post)
            ui.open_thread(mobile_post)
            trigger = f'{mobile_selector} [data-acceptance-id="social-reaction-trigger"]'
            ui.click(trigger, "open Desktop reaction picker")
            ui.click('[data-acceptance-id="social-reaction-pick-1"]', "Desktop thumbs-up")
            ui.click(trigger, "close Desktop reaction picker")
            self._open_mobile_moments(mobile_id)
            self._wait_mobile_post_visible(mobile_id, mobile_post, mobile_text)
            reaction = self.runtime.wait_until(
                lambda: self.observe_mobile_thumb(mobile_id, mobile_post),
                "iOS receives Desktop thumbs-up", timeout_seconds=STEP_TIMEOUT,
            )
            evidence["iosReceivedThumb"] = self._capture_mobile_interaction(
                mobile_id, f'[data-post-id="{mobile_token}"] [data-acceptance-id="social-reaction-chip-1"]',
                "received-desktop-reaction",
            )
            self.assert_condition("desktop_reaction_ios_receiver", reaction["count"] == "1")
            evidence["reactionsDesktop"] = self.capture_desktop(desktop_id, "single-station-reactions-desktop")
            evidence["reactionsIos"] = self._capture_mobile(mobile_id, "single-station-reactions-ios")
            self._scenario_end(SCENARIO_IDS[3], ui_resource="desktop+ios:reaction-pick",
                receiver_resource="desktop+ios:thumbs-up-visible", supporting_resource="native:reaction-convergence")
            evidence["desktopUiActions"] = ui.actions
            completed = True
        finally:
            cleanup = cleanup_preserving_primary_failure(
                lambda: self.runtime.cleanup(save_desktop_log=self.save_app_log),
                self.report, "Single-Station Desktop and iOS Social",
            )
            self.report.runtime["cleanup"] = cleanup
            if completed and not cleanup.get("cleanupErrors"):
                self.ledger.record(SuiteRuntimeAction.CLEANUP_COMPLETE)
                suite_report = self.ledger.require_valid()
        if cleanup.get("cleanupErrors") or suite_report is None:
            raise GateError("Single-Station Social Suite cleanup or lifecycle is incomplete")
        return {
            "sourceIdentity": source, "stationServiceIds": [station_id],
            "postIdentityDigests": {"desktop": self._sha256(desktop_post), "ios": self._sha256(mobile_post)},
            "scenarioIds": list(SCENARIO_IDS), "suiteRuntime": suite_report,
            "evidence": evidence, "cleanup": cleanup,
            "provenScope": ["single-Station macOS Desktop and iOS private text, comments and post reactions"],
            "unprovenScope": ["public feed", "media", "restart", "revocation", "cross-Station", "Android"],
        }

    def publish_desktop_via_ui(self, client_id: str, text: str, ui: SocialCommentUI) -> str:
        """Use the original draft fixture, then the real composer input and submit."""
        staged = self._desktop_moments_action(client_id, "stageFriendsDraft", {
            "draftId": f"single-station-{time.time_ns()}", "revision": 1,
            "text": text, "momentKind": "TEXT",
        })
        if staged.get("present") is not True:
            raise GateError("Desktop FRIENDS draft fixture is unavailable")
        self._open_desktop_moments(client_id)
        session = self.runtime.desktop_session(client_id)
        if session is None:
            raise GateError("Desktop Social interaction session is unavailable")

        def matching_post_ids() -> list[str]:
            ids = session.execute_script("""
return [...document.querySelectorAll('[data-acceptance-id="social-moment-card"]')]
  .filter(card => (card.textContent || '').includes(arguments[0]))
  .map(card => card.getAttribute('data-post-id')).filter(Boolean);
""", text)
            return ids if isinstance(ids, list) else []

        before_ids = set(matching_post_ids())
        ui.click('[data-acceptance-id="social-composer-open"]', "open Desktop Moment composer")
        field = self.runtime.wait_until(lambda: ui.visible('textarea[data-moments-composer-input]'),
            "Desktop composer input", timeout_seconds=STEP_TIMEOUT)
        field.clear()
        field.send_keys(text)
        ui.click('[data-acceptance-id="social-composer-publish"]', "prepare Desktop FRIENDS recipients")

        terminal_states = {
            "PRIVATE_UNSUPPORTED", "RECIPIENT_KEY_UNAVAILABLE",
            "AUDIENCE_TOO_LARGE", "PUBLISH_FAILED",
        }

        def require_not_rejected(snapshot: dict[str, Any]) -> None:
            state = snapshot.get("publishState")
            if state in terminal_states:
                raise GateError(
                    f"Desktop FRIENDS publication rejected: state={state}, "
                    f"code={snapshot.get('publishErrorCode')}"
                )

        def recipients_ready() -> dict[str, Any] | None:
            snapshot = self._desktop_moments_action(client_id, "snapshot")
            return snapshot if snapshot.get("publishState") in terminal_states | {"READY_PRIVATE"} else None

        prepared = self.runtime.wait_until(
            recipients_ready,
            "Desktop FRIENDS recipients ready", timeout_seconds=STEP_TIMEOUT,
        )
        # The shared wait retries observation errors. Return an authoritative
        # terminal snapshot from its predicate, then reject outside that catch.
        require_not_rejected(prepared)
        ui.click('[data-acceptance-id="social-composer-publish"]', "publish Desktop FRIENDS Moment")

        def published() -> dict[str, Any] | None:
            snapshot = self._desktop_moments_action(client_id, "snapshot")
            if snapshot.get("publishState") in terminal_states:
                return snapshot
            draft = snapshot.get("draft")
            if (
                snapshot.get("publishState") != "IDLE"
                or not isinstance(draft, dict) or draft.get("present") is not False
            ):
                return None
            ids = matching_post_ids()
            if len(ids) == 1 and ids[0] not in before_ids:
                return {**snapshot, "canonicalPostId": str(ids[0])}
            return None
        result = self.runtime.wait_until(published, "Desktop published canonical post", timeout_seconds=STEP_TIMEOUT)
        require_not_rejected(result)
        return result["canonicalPostId"]

    def capture_desktop(self, client_id: str, label: str) -> dict[str, Any]:
        session = self.runtime.desktop_session(client_id)
        if session is None:
            raise GateError("Desktop Social capture session is unavailable")
        return {"screenshot": self.save_screenshot(session, label), "dom": self.save_dom(session, label)}

    def observe_mobile_thumb(self, client_id: str, post_id: str) -> dict[str, Any] | None:
        token = self._selector_token(post_id, "Post")
        read = self._mobile_action(client_id, "moments.private.read", {"postId": post_id})
        reactions = read.get("reactions")
        if read.get("reactionsHydrated") is not True or not isinstance(reactions, list):
            return None
        thumb = next((row for row in reactions if isinstance(row, dict)
            and row.get("kind") == 1 and row.get("count") == "1"
            and row.get("reactedByViewer") is False), None)
        if thumb is None:
            return None
        selector = f'[data-post-id="{token}"] [data-acceptance-id="social-reaction-chip-1"] .sk-react-count'
        visible = self._mobile_observe(client_id, selector, expected_text="1")
        return {"count": "1", "visible": visible} if visible else None


def main() -> int:
    return Gate().execute()


if __name__ == "__main__":
    raise SystemExit(main())
