from __future__ import annotations

import math
import re
from collections.abc import Mapping
from typing import Any

from tooling.acceptance.core import DriverError


def project_reliability_drafts(value: object) -> dict[str, Any]:
    """Export the draft identities needed by Chat from the full Mobile snapshot."""
    if (
        not isinstance(value, Mapping)
        or set(value) != {"runtime", "commands", "drafts", "checkpoints"}
        or not isinstance(value["runtime"], Mapping)
        or any(not isinstance(value[field], list) for field in ("commands", "drafts", "checkpoints"))
    ):
        raise DriverError("Mobile reliability snapshot has an invalid shape")
    identities = []
    fields = {"key", "kind", "surfaceKind", "targetId", "updatedAtMs", "payloadSha256"}
    for draft in value["drafts"]:
        if not isinstance(draft, Mapping) or set(draft) != fields:
            raise DriverError("Mobile reliability draft metadata has an invalid shape")
        timestamp = draft["updatedAtMs"]
        if (
            not isinstance(draft["kind"], str) or draft["kind"] not in {"chat", "moments"}
            or draft["surfaceKind"] != ("chat" if draft["kind"] == "chat" else "moment")
            or any(not isinstance(draft[field], str) or not draft[field]
                   for field in ("key", "targetId", "payloadSha256"))
            or not re.fullmatch(r"[0-9a-f]{64}", draft["payloadSha256"])
            or type(timestamp) not in (int, float) or not math.isfinite(timestamp) or timestamp < 0
        ):
            raise DriverError("Mobile reliability draft metadata is invalid")
        identities.append({field: draft[field] for field in ("kind", "targetId", "payloadSha256")})
    # Storage keys, payloads and unrelated command details do not cross this
    # Chat capability. The ordinary secret-field checker still checks the result.
    return {"drafts": identities}


def project_recovery_admission(value: object) -> dict[str, Any]:
    """Keep recovery state and write admission, without parent-local details."""
    fields = {"hasActiveRecovery", "isWriteBlocked", "writeAdmission", "updatedAtMs", "states"}
    if not isinstance(value, Mapping) or set(value) != fields:
        raise DriverError("Mobile recovery snapshot has an invalid shape")
    admission = value["writeAdmission"]
    timestamp = value["updatedAtMs"]
    if (
        any(type(value[field]) is not bool for field in ("hasActiveRecovery", "isWriteBlocked"))
        or not isinstance(admission, Mapping) or set(admission) != {"open", "reason"}
        or type(admission["open"]) is not bool
        or (admission["reason"] is not None and not isinstance(admission["reason"], str))
        or type(timestamp) not in (int, float) or not math.isfinite(timestamp) or timestamp < 0
        or not isinstance(value["states"], list)
    ):
        raise DriverError("Mobile recovery admission is invalid")
    states = []
    for state in value["states"]:
        if (
            not isinstance(state, Mapping) or "kind" not in state
            or set(state) - {"kind", "count", "actions", "detail"}
            or not isinstance(state["kind"], str) or not state["kind"]
            or ("detail" in state and not isinstance(state["detail"], Mapping))
            or ("count" in state and (type(state["count"]) is not int or state["count"] < 0))
            or ("actions" in state and (not isinstance(state["actions"], list)
                or any(not isinstance(action, str) for action in state["actions"])))
        ):
            raise DriverError("Mobile recovery state is invalid")
        states.append({key: item for key, item in state.items() if key != "detail"})
    return {**value, "writeAdmission": dict(admission), "states": states}


SOCIAL_SAME_STATION_MIXED_GATE_ID = "social-same-station-mobile-desktop-e2e"

CHAT_MIXED_NATIVE_GATE_IDS = frozenset(
    {
        "chat-lifecycle-call-resolution-e2e",
        "chat-lifecycle-group-live-e2e",
        "chat-lifecycle-mixed-client-cross-station-e2e",
        "chat-lifecycle-mixed-client-group-mls-e2e",
        "chat-lifecycle-mixed-client-multi-device-e2e",
        "chat-lifecycle-mixed-client-same-station-e2e",
        "station-access-session-class-suite-e2e",
        SOCIAL_SAME_STATION_MIXED_GATE_ID,
    }
)
SOCIAL_CROSS_STATION_MIXED_GATE_IDS = frozenset(
    {
        "social-cross-station-mobile-desktop-e2e",
    }
)
STATION_ACCESS_NATIVE_GATE_IDS = frozenset(
    {
        "station-access-auth-e2e",
        "station-access-federation-boundary-e2e",
        "station-access-scope-isolation-e2e",
    }
)

STATION_LIFECYCLE_CHILD_HARNESS_ACTIONS = frozenset(
    {
        "cleanup",
        "lifecycle.restart",
        "lifecycle.resume",
        "lifecycle.scope.read",
        "lifecycle.snapshot",
        "lifecycle.suspend",
        "lifecycle.waitReady",
        "recovery.snapshot",
        "session.logout",
        "settings.device.read",
        "settings.device.update",
        "settings.notifications.read",
        "settings.notifications.update",
        "settings.profile.read",
        "settings.profile.update",
        "social.reconcile",
    }
)

CHAT_MIXED_NATIVE_CHILD_HARNESS_ACTIONS = frozenset(
    {
        "build.identity",
        "acceptCall",
        "callResolutionState",
        "callSnapshot",
        "callMediaStats",
        "callRestartConnection",
        "cleanup",
        "getRealtimeDevice",
        "groupCallStart",
        "groupCallLeave",
        "groupCallToggleMic",
        "groupCallToggleCamera",
        "groupCallSnapshot",
        "groupCallMediaStats",
        "initiateCall",
        "lifecycle.restart",
        "lifecycle.resume",
        "lifecycle.scope.read",
        "lifecycle.suspend",
        "lifecycle.waitReady",
        "messaging.attachment.open",
        "messaging.attachment.stage",
        "messaging.command.read",
        "messaging.createDirect",
        "messaging.createGroup",
        "messaging.interact",
        "messaging.projection.read",
        "messaging.read",
        "messaging.reconcile",
        "messaging.search",
        "messaging.send",
        "messaging.typing",
        "navigation.apply",
        "navigation.snapshot",
        "recovery.snapshot",
        "reliability.snapshot",
        "rejectCall",
        "settings.profile.read",
        "social.projection.read",
        "social.reconcile",
    }
)

SOCIAL_CROSS_STATION_MIXED_CHILD_HARNESS_ACTIONS = frozenset(
    {
        "cleanup",
        "getRealtimeDevice",
        "lifecycle.restart",
        "lifecycle.scope.read",
        "lifecycle.waitReady",
        "messaging.reconcile",
        "recovery.backup.fixture.prepare",
        "recovery.backup.inventory",
        "moments.private.comment.submit",
        "moments.private.comments.read",
        "moments.private.interaction.replay",
        "moments.private.interaction.observe",
        "moments.private.publishText",
        "moments.private.read",
        "moments.private.reconcile",
        "moments.private.snapshot",
        "navigation.apply",
        "navigation.snapshot",
        "recovery.snapshot",
        "social.reconcile",
    }
)

STATION_ACCESS_NATIVE_CHILD_HARNESS_ACTIONS = frozenset(
    {
        "cleanup",
        "federation.context.read",
        "getRealtimeDevice",
        "lifecycle.restart",
        "lifecycle.scope.read",
        "lifecycle.waitReady",
        "messaging.createDirect",
        "messaging.createGroup",
        "messaging.projection.read",
        "messaging.reconcile",
        "recovery.snapshot",
        "session.logout",
        "social.people.search",
        "social.reconcile",
    }
)


def child_callable_harness_actions(gate_id: str) -> frozenset[str]:
    if gate_id == SOCIAL_SAME_STATION_MIXED_GATE_ID:
        return SOCIAL_CROSS_STATION_MIXED_CHILD_HARNESS_ACTIONS
    if gate_id in CHAT_MIXED_NATIVE_GATE_IDS:
        return CHAT_MIXED_NATIVE_CHILD_HARNESS_ACTIONS
    if gate_id in SOCIAL_CROSS_STATION_MIXED_GATE_IDS:
        return SOCIAL_CROSS_STATION_MIXED_CHILD_HARNESS_ACTIONS
    if gate_id in STATION_ACCESS_NATIVE_GATE_IDS:
        return STATION_ACCESS_NATIVE_CHILD_HARNESS_ACTIONS
    return STATION_LIFECYCLE_CHILD_HARNESS_ACTIONS
