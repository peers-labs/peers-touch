#!/usr/bin/env python3
"""Exercise native Desktop/Mobile and Mobile/Mobile pairs across Stations."""

from __future__ import annotations

import json
import os
import time
from typing import Any

from tooling.acceptance.core import (
    AcceptanceGate,
    GateError,
)
from tooling.acceptance.gates.chat.mixed_native_runtime import (
    MixedNativeRuntime,
    compact_json,
)
from tooling.acceptance.gates.chat.mixed_native_text import (
    MIXED_DIRECTIONS,
    MixedNativeText,
    exchange_mobile_pair_text,
)
from tooling.acceptance.gates.chat.native_support import (
    cleanup_preserving_primary_failure,
)

GATE_ID = "chat-lifecycle-mixed-client-cross-station-e2e"
REPORT_PATH = None
STEP_TIMEOUT = float(os.environ.get("CHAT_NATIVE_STEP_TIMEOUT_SECONDS", "120"))

REQUIRED_ASSERTIONS = frozenset({
    "federated_direct_delivery",
    "federated_group_delivery",
    "offline_queue_drain",
    "reconnect_state_recovery",
    "desktop_restart_state_recovery",
    "cross_station_typing",
    "cross_station_receipt",
    "federated_mobile_pair_direct_delivery",
    "federated_mobile_pair_group_delivery",
    "desktop_drafts_isolated",
})


class MixedClientCrossStationGate(AcceptanceGate):
    """Alice Desktop and Charlie Mobile on Station A pair with Bob Mobile on B."""

    gate_id = GATE_ID
    phase = "CCU-W06"
    bom = ("CCU-G06",)
    spec = ("chat-lifecycle-mixed-client",)
    report_path = REPORT_PATH
    evidence_dir = None

    def __init__(
        self,
        *,
        runtime: MixedNativeRuntime | None = None,
    ) -> None:
        super().__init__()
        self.runtime = runtime or MixedNativeRuntime.from_environment(
            self.gate_id
        )
        self.runtime_binding = self.runtime.desktop_binding
        self.report.manifest = self.runtime.manifest
        self.report.runtime.update(
            {
                "runtimeCell": "desktop-macos-native+ios-simulator",
                "journey": "mixed-client-cross-station",
                "cleanup": {},
            }
        )

    def run(self) -> dict[str, Any]:
        desktop_id = "desktop-alice"
        mobile_id = "sim-ios"
        mobile_peer_id = "sim-ios-peer"
        cleanup: dict[str, Any] = {}
        try:
            for client_id in (desktop_id, mobile_id, mobile_peer_id):
                self.runtime.start_client(
                    client_id,
                    window_slot=0,
                    window_count=1,
                )
                self.report.add_actor(
                    self.runtime.actor_runtime(client_id)
                )
            desktop = self.runtime.identities[desktop_id]
            mobile = self.runtime.identities[mobile_id]
            mobile_peer = self.runtime.identities[mobile_peer_id]
            if desktop.station_service_id == mobile.station_service_id:
                raise GateError("cross-Station clients share one Station")
            if (
                mobile.station_service_id == mobile_peer.station_service_id
                or mobile.station_peer_id == mobile_peer.station_peer_id
                or mobile.ptid == mobile_peer.ptid
                or mobile.device_id == mobile_peer.device_id
            ):
                raise GateError("cross-Station Mobile pair requires distinct actors, devices, and Stations")
            source_identity = self.runtime.source_identity()

            direct_id = self.runtime.create_direct(
                desktop_id,
                mobile_id,
                federation_id=desktop.federation_id,
                timeout_seconds=STEP_TIMEOUT,
            )
            visible = MixedNativeText(
                self.runtime, self, desktop_id=desktop_id, mobile_id=mobile_id,
                timeout_seconds=STEP_TIMEOUT,
            )
            sample = f"cross-{time.time_ns()}"
            direct = visible.exchange(direct_id, "direct", sample=sample)
            self.assert_condition("federated_direct_delivery", direct.keys() == MIXED_DIRECTIONS)
            self.assert_condition(
                "cross_station_typing",
                all(row["typingCleared"] for row in direct.values()),
            )
            self.assert_condition(
                "cross_station_receipt",
                all(row["senderReceipt"] == "read" for row in direct.values()),
            )

            offline_text = f"ccu-cross-offline-{time.time_ns()}"
            self.runtime.set_mobile_suspended(mobile_id, True)
            try:
                offline_message_id = visible.send_desktop(direct_id, offline_text)
            finally:
                self.runtime.set_mobile_suspended(mobile_id, False)
            offline_received = self.runtime.wait_for_message(
                mobile_id,
                direct_id,
                offline_message_id,
                lambda value: value.get("plaintext") == offline_text,
                kind="direct",
                timeout_seconds=STEP_TIMEOUT,
                description="cross-Station offline queue drain",
            )
            visible.mobile.wait_message(offline_message_id, offline_text, own=False)
            self.assert_condition(
                "offline_queue_drain",
                offline_received.get("messageId") == offline_message_id,
            )
            reply_text = f"ccu-cross-restored-reply-{time.time_ns()}"
            visible.mobile.write(reply_text)
            visible.mobile.send()
            reply_id = visible.wait_desktop_message(direct_id, reply_text, own=False)
            visible.mobile.wait_message(reply_id, reply_text, own=True)
            self.runtime.wait_for_message(
                desktop_id, direct_id, reply_id,
                lambda value: value.get("plaintext") == reply_text,
                kind="direct", timeout_seconds=STEP_TIMEOUT,
                description="Desktop receives Mobile reply after resume",
            )

            self.runtime.interact(
                mobile_id,
                direct_id,
                offline_message_id,
                kind="direct",
                interaction="reaction",
                reaction="ack",
            )
            self.runtime.wait_for_message(
                desktop_id,
                direct_id,
                offline_message_id,
                lambda value: any(
                    isinstance(reaction, dict)
                    and reaction.get("actorPtid") == mobile.ptid
                    and reaction.get("reaction") == "ack"
                    for reaction in value.get("reactions", ())
                ),
                kind="direct",
                timeout_seconds=STEP_TIMEOUT,
                description="cross-Station interaction convergence",
            )

            self.runtime.restart_client(
                mobile_id,
                timeout_seconds=STEP_TIMEOUT,
            )
            restart_readback = self.runtime.wait_for_message(
                mobile_id,
                direct_id,
                offline_message_id,
                lambda value: value.get("plaintext") == offline_text,
                kind="direct",
                timeout_seconds=STEP_TIMEOUT,
                description="cross-Station Mobile restart readback",
            )
            visible.mobile.open(direct_id, "direct")
            visible.mobile.wait_message(offline_message_id, offline_text, own=False)
            mobile_restart_capture = visible.mobile.capture(f"{sample}-mobile-restart")
            self.assert_condition(
                "reconnect_state_recovery",
                (
                    restart_readback.get("messageId")
                    == offline_message_id
                    and self.runtime.message_occurrences(
                        mobile_id,
                        direct_id,
                        offline_message_id,
                        kind="direct",
                    )
                    == 1
                ),
                compact_json(restart_readback),
            )

            self.runtime.restart_desktop_session(
                desktop_id, window_slot=0, window_count=1, timeout_seconds=STEP_TIMEOUT,
            )
            self.report.add_actor(self.runtime.actor_runtime(desktop_id))
            visible = MixedNativeText(
                self.runtime, self, desktop_id=desktop_id, mobile_id=mobile_id,
                timeout_seconds=STEP_TIMEOUT,
            )
            visible.open(direct_id, "direct")
            desktop_readback_id = visible.wait_desktop_message(direct_id, reply_text, own=False)
            self.assert_condition(
                "desktop_restart_state_recovery",
                desktop_readback_id == reply_id
                and self.runtime.message_occurrences(desktop_id, direct_id, reply_id, kind="direct") == 1,
            )
            desktop_restart_capture = {
                "screenshot": self.save_screenshot(visible.desktop, f"{sample}-desktop-restart"),
                "dom": self.save_dom(visible.desktop, f"{sample}-desktop-restart"),
            }

            group_id = self.runtime.create_group(
                desktop_id,
                (mobile_id,),
                federation_id=desktop.federation_id,
                name="CCU Cross Station",
                timeout_seconds=STEP_TIMEOUT,
            )
            group = visible.exchange(group_id, "group", sample=sample)
            self.assert_condition("federated_group_delivery", group.keys() == MIXED_DIRECTIONS)
            drafts = visible.prove_desktop_draft_isolation(direct_id, group_id, sample=sample)
            self.assert_condition("desktop_drafts_isolated", set(drafts) == {"direct", "group"})

            mobile_direct_id = self.runtime.create_direct(
                mobile_id, mobile_peer_id, federation_id=mobile.federation_id,
                timeout_seconds=STEP_TIMEOUT,
            )
            mobile_group_id = self.runtime.create_group(
                mobile_id, (mobile_peer_id,), federation_id=mobile.federation_id,
                name="CCU Cross Station Mobile Pair", timeout_seconds=STEP_TIMEOUT,
            )
            mobile_pair = {}
            for kind, conversation_id in (("direct", mobile_direct_id), ("group", mobile_group_id)):
                result = exchange_mobile_pair_text(
                    self.runtime, first_id=mobile_id, second_id=mobile_peer_id,
                    conversation_id=conversation_id, kind=kind, sample=f"{sample}-ios",
                    timeout_seconds=STEP_TIMEOUT,
                )
                self.assert_condition(
                    f"federated_mobile_pair_{kind}_delivery",
                    result.keys() == {"forward", "reverse"}
                    and result["forward"]["messageId"] != result["reverse"]["messageId"],
                )
                mobile_pair[kind] = {"conversationId": conversation_id, "directions": result}
        finally:
            cleanup = cleanup_preserving_primary_failure(
                lambda: self.runtime.cleanup(
                    save_desktop_log=self.save_app_log
                ),
                self.report,
                "Mixed-client cross-Station",
            )
            self.report.runtime["cleanup"] = cleanup

        missing = REQUIRED_ASSERTIONS - {
            assertion.name for assertion in self.report.assertions
        }
        if missing:
            raise GateError(
                f"required assertions are missing: {sorted(missing)}"
            )
        if cleanup.get("cleanupErrors"):
            raise GateError(
                "Mixed-client cross-Station cleanup failed: "
                f"{json.dumps(cleanup, sort_keys=True)}"
            )
        return {
            "sourceIdentity": source_identity,
            "stationServiceIds": [
                desktop.station_service_id,
                mobile.station_service_id,
            ],
            "directConversationId": direct_id,
            "groupConversationId": group_id,
            "visibleText": {"direct": direct, "group": group},
            "visibleDrafts": drafts,
            "restartReadback": {
                "desktopMessageId": reply_id, "mobileMessageId": offline_message_id,
                "desktopCapture": desktop_restart_capture, "mobileCapture": mobile_restart_capture,
            },
            "mobilePair": mobile_pair,
            "cleanup": cleanup,
        }


def main() -> int:
    return MixedClientCrossStationGate().execute()


if __name__ == "__main__":
    raise SystemExit(main())
