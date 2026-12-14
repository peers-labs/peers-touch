"""Domain-neutral technique registry, function-class classifier and card resolver.

This module is Acceptance Infra: it declares the generic technique vocabulary
from
``docs/architecture/engineering/material-atlas/acceptance-process.md``
§3 (technique hierarchy), §5 (technique card schema) and §6 (functional
technique matrix), then maps requirement material to the strongest real-user
technique card.

It deliberately contains no product selectors, business gate ids or domain
fixtures.  The function-class matrix is generic policy data; business Gate
implementations remain responsible for actually exercising the declared
technique (enforced later by the Runner and gap detector).

Invariants enforced here:

* action drivers are real input/observation owners only -- screenshots and
  coordinate interaction can never be the action authority;
* every card records the forbidden coordinate-click exception unless semantic
  access is unavailable and the exception is recorded elsewhere;
* the classifier is deterministic rule-based; unknown material falls back to
  the strongest generic real-user card, never to coordinate-first interaction.
"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

CARD_SCHEMA_VERSION = "material-technique-card/1"

# ---------------------------------------------------------------------------
# Registry: action drivers (real input owners)
# ---------------------------------------------------------------------------

DRIVER_TAURI_WEBDRIVER = "tauri-webdriver"
DRIVER_APPIUM = "appium"
DRIVER_MACOS_AX_HID = "macos-ax-hid"
DRIVER_CDP_WEBDRIVER = "cdp-webdriver"
DRIVER_NATIVE_DIALOG = "native-dialog-driver"
DRIVER_OS_PICKER = "os-picker-driver"
DRIVER_NATIVE_DOCUMENT = "native-document-driver"
DRIVER_NATIVE_LIFECYCLE = "native-lifecycle-driver"

DRIVER_IDS: frozenset[str] = frozenset(
    {
        DRIVER_TAURI_WEBDRIVER,
        DRIVER_APPIUM,
        DRIVER_MACOS_AX_HID,
        DRIVER_CDP_WEBDRIVER,
        DRIVER_NATIVE_DIALOG,
        DRIVER_OS_PICKER,
        DRIVER_NATIVE_DOCUMENT,
        DRIVER_NATIVE_LIFECYCLE,
    }
)

# Real input methods.  Synthetic ``element.click()`` without input events is
# explicitly excluded by design §4 and is not a registered method.
METHOD_REAL_CLICK = "real-click"
METHOD_REAL_INPUT = "real-input"
METHOD_REAL_KEYSTROKE = "real-keystroke"
METHOD_REAL_TAP = "real-tap"
METHOD_REAL_DIALOG_ACTION = "real-dialog-action"
METHOD_REAL_PICKER_SELECTION = "real-picker-selection"
METHOD_REAL_NAVIGATE = "real-navigate"
METHOD_REAL_DRAG_DROP = "real-drag-drop"
METHOD_REAL_LIFECYCLE_ACTION = "real-lifecycle-action"
METHOD_REAL_SYSTEM_SETTINGS = "real-system-settings"

METHOD_IDS: frozenset[str] = frozenset(
    {
        METHOD_REAL_CLICK,
        METHOD_REAL_INPUT,
        METHOD_REAL_KEYSTROKE,
        METHOD_REAL_TAP,
        METHOD_REAL_DIALOG_ACTION,
        METHOD_REAL_PICKER_SELECTION,
        METHOD_REAL_NAVIGATE,
        METHOD_REAL_DRAG_DROP,
        METHOD_REAL_LIFECYCLE_ACTION,
        METHOD_REAL_SYSTEM_SETTINGS,
    }
)

# Stable semantic identity tiers (design §3.1).
IDENTITY_DATA_ACTION_ID = "data-action-id"
IDENTITY_DATA_TESTID = "data-testid"
IDENTITY_ARIA_ROLE_NAME = "aria-role-name"
IDENTITY_AX_IDENTIFIER = "ax-identifier"
IDENTITY_APPIUM_ACCESSIBILITY_ID = "appium-accessibility-id"
IDENTITY_SEMANTIC_LABEL = "semantic-label"
IDENTITY_OS_DIALOG_ELEMENT = "os-dialog-element"

IDENTITY_IDS: frozenset[str] = frozenset(
    {
        IDENTITY_DATA_ACTION_ID,
        IDENTITY_DATA_TESTID,
        IDENTITY_ARIA_ROLE_NAME,
        IDENTITY_AX_IDENTIFIER,
        IDENTITY_APPIUM_ACCESSIBILITY_ID,
        IDENTITY_SEMANTIC_LABEL,
        IDENTITY_OS_DIALOG_ELEMENT,
    }
)

# ---------------------------------------------------------------------------
# Registry: read-only observation techniques (design §3.4 / §6 readback column)
# ---------------------------------------------------------------------------

OBS_DOM_AX_READBACK = "dom-accessibility-readback"
OBS_STATION_READBACK = "station-readback"
OBS_EVENT_FRAME_CAPTURE = "event-frame-capture"
OBS_RECEIVER_UI_READBACK = "receiver-ui-readback"
OBS_INPUT_STATE_READBACK = "input-state-readback"
OBS_TYPING_FRAME_READBACK = "typing-frame-readback"
OBS_RECEIPT_STATE_READBACK = "receipt-state-readback"
OBS_DRAFT_HASH_READBACK = "draft-hash-readback"
OBS_STATION_ABSENCE_READBACK = "station-absence-readback"
OBS_PERMISSION_READBACK = "permission-readback"
OBS_MEDIA_TRACK_READBACK = "media-track-readback"
OBS_RESOURCE_STATE_READBACK = "resource-state-readback"
OBS_ATTACHMENT_BYTES_READBACK = "attachment-bytes-readback"
OBS_RECEIVER_DECODE_READBACK = "receiver-decode-readback"
OBS_AUDIO_EVIDENCE_READBACK = "audio-evidence-readback"
OBS_FILE_BYTES_READBACK = "file-bytes-readback"
OBS_FILE_PATH_READBACK = "file-path-readback"
OBS_SSE_EVENT_CHAIN_CAPTURE = "sse-event-chain-capture"
OBS_TURN_READBACK = "turn-readback"
OBS_QUEUE_DECISION_READBACK = "queue-decision-readback"
OBS_IDEMPOTENT_DECISION_READBACK = "idempotent-decision-readback"
OBS_NETWORK_WORKER_RECEIPT = "network-worker-receipt"
OBS_WINDOW_AX_LINEAGE_READBACK = "window-ax-lineage-readback"
OBS_GEOMETRY_STYLE_READBACK = "geometry-computed-style-readback"
OBS_PROCESS_STATE_READBACK = "process-state-readback"
OBS_STORAGE_STATE_READBACK = "storage-state-readback"
OBS_INDEX_READBACK = "index-readback"
OBS_CROSS_CLIENT_HASH_READBACK = "cross-client-hash-readback"

OBSERVATION_IDS: frozenset[str] = frozenset(
    {
        OBS_DOM_AX_READBACK,
        OBS_STATION_READBACK,
        OBS_EVENT_FRAME_CAPTURE,
        OBS_RECEIVER_UI_READBACK,
        OBS_INPUT_STATE_READBACK,
        OBS_TYPING_FRAME_READBACK,
        OBS_RECEIPT_STATE_READBACK,
        OBS_DRAFT_HASH_READBACK,
        OBS_STATION_ABSENCE_READBACK,
        OBS_PERMISSION_READBACK,
        OBS_MEDIA_TRACK_READBACK,
        OBS_RESOURCE_STATE_READBACK,
        OBS_ATTACHMENT_BYTES_READBACK,
        OBS_RECEIVER_DECODE_READBACK,
        OBS_AUDIO_EVIDENCE_READBACK,
        OBS_FILE_BYTES_READBACK,
        OBS_FILE_PATH_READBACK,
        OBS_SSE_EVENT_CHAIN_CAPTURE,
        OBS_TURN_READBACK,
        OBS_QUEUE_DECISION_READBACK,
        OBS_IDEMPOTENT_DECISION_READBACK,
        OBS_NETWORK_WORKER_RECEIPT,
        OBS_WINDOW_AX_LINEAGE_READBACK,
        OBS_GEOMETRY_STYLE_READBACK,
        OBS_PROCESS_STATE_READBACK,
        OBS_STORAGE_STATE_READBACK,
        OBS_INDEX_READBACK,
        OBS_CROSS_CLIENT_HASH_READBACK,
    }
)

# ---------------------------------------------------------------------------
# Registry: evidence techniques (design §5 example + §6 screenshot roles)
# ---------------------------------------------------------------------------

EVID_AX_TREE = "ax-tree"
EVID_WINDOW_SCREENSHOT = "window-screenshot"
EVID_DEVICE_SCREENSHOT = "device-screenshot"
EVID_SAVED_FILE_ARTIFACT = "saved-file-artifact"
EVID_AUDIO_ARTIFACT = "audio-recording-artifact"

EVIDENCE_IDS: frozenset[str] = frozenset(
    {
        EVID_AX_TREE,
        EVID_WINDOW_SCREENSHOT,
        EVID_DEVICE_SCREENSHOT,
        EVID_SAVED_FILE_ARTIFACT,
        EVID_AUDIO_ARTIFACT,
    }
)

# Every registered technique id (drivers + observation + evidence).
TECHNIQUE_IDS: frozenset[str] = DRIVER_IDS | OBSERVATION_IDS | EVIDENCE_IDS

SCREENSHOT_IDS: frozenset[str] = frozenset(
    {EVID_WINDOW_SCREENSHOT, EVID_DEVICE_SCREENSHOT}
)

INSTRUMENTATION_READ_ONLY = "read-only"
INSTRUMENTATION_MODES: frozenset[str] = frozenset({INSTRUMENTATION_READ_ONLY})

COORDINATE_EXCEPTION_FORBIDDEN = "forbidden-unless-semantic-unavailable"

# Controlled vocabulary for the visual.screenshot role (the §6 "Screenshot role"
# column).  All roles keep screenshots evidence-only.
SHOT_REQUIRED_FINAL_STATE = "required-final-state"
SHOT_REQUIRED_FAILURE_OR_FINAL = "required-failure-or-final"
SHOT_SUPPORTING_ONLY = "supporting-only"
SHOT_PERMISSION_SURFACE = "permission-surface"
SHOT_BEFORE_AFTER = "before-after"
SHOT_PICKER_EVIDENCE = "picker-evidence"
SHOT_UI_EVIDENCE = "ui-evidence"
SHOT_DIALOG_EVIDENCE = "dialog-evidence"
SHOT_RESULT_EVIDENCE = "result-evidence"
SHOT_STATE_EVIDENCE = "state-evidence"
SHOT_CONFLICT_EVIDENCE = "conflict-evidence"
SHOT_PAGE_EVIDENCE = "page-evidence"
SHOT_MIRROR_LAYOUT = "mirror-layout-evidence"
SHOT_FAILURE_EVIDENCE = "failure-evidence"
SHOT_REQUIRED_FOR_LAYOUT = "required-for-layout"

SCREENSHOT_ROLES: frozenset[str] = frozenset(
    {
        SHOT_REQUIRED_FINAL_STATE,
        SHOT_REQUIRED_FAILURE_OR_FINAL,
        SHOT_SUPPORTING_ONLY,
        SHOT_PERMISSION_SURFACE,
        SHOT_BEFORE_AFTER,
        SHOT_PICKER_EVIDENCE,
        SHOT_UI_EVIDENCE,
        SHOT_DIALOG_EVIDENCE,
        SHOT_RESULT_EVIDENCE,
        SHOT_STATE_EVIDENCE,
        SHOT_CONFLICT_EVIDENCE,
        SHOT_PAGE_EVIDENCE,
        SHOT_MIRROR_LAYOUT,
        SHOT_FAILURE_EVIDENCE,
        SHOT_REQUIRED_FOR_LAYOUT,
    }
)

# ---------------------------------------------------------------------------
# Function classes (design §6 matrix rows) + generic fallback
# ---------------------------------------------------------------------------

CLASS_DESKTOP_MESSAGE_SEND = "desktop-message-send"
CLASS_MOBILE_CHAT = "mobile-chat"
CLASS_TYPING = "typing"
CLASS_RECEIPTS = "receipts"
CLASS_DRAFT_RESTORE = "draft-restore"
CLASS_CALL_PERMISSIONS = "call-permissions"
CLASS_CALL_FAILURE_CARD = "call-failure-card"
CLASS_PHOTO_PICKER = "photo-picker"
CLASS_RECORDING = "recording"
CLASS_FILE_SAVE = "file-save"
CLASS_AGENT_TURN = "agent-turn"
CLASS_QUEUE_STOP_RETRY = "queue-stop-retry"
CLASS_APPROVAL_RACE = "approval-race"
CLASS_BROWSER_CDP = "browser-cdp"
CLASS_COMPUTER_USE = "computer-use"
CLASS_LAYOUT_A11Y = "layout-a11y"
CLASS_SEARCH = "search"
CLASS_RECOVERY = "recovery"
CLASS_GENERIC_REAL_USER = "generic-real-user"

# Matrix order is the deterministic tie-break when signals score equally.
TECHNIQUE_CLASSES: tuple[str, ...] = (
    CLASS_DESKTOP_MESSAGE_SEND,
    CLASS_MOBILE_CHAT,
    CLASS_TYPING,
    CLASS_RECEIPTS,
    CLASS_DRAFT_RESTORE,
    CLASS_CALL_PERMISSIONS,
    CLASS_CALL_FAILURE_CARD,
    CLASS_PHOTO_PICKER,
    CLASS_RECORDING,
    CLASS_FILE_SAVE,
    CLASS_AGENT_TURN,
    CLASS_QUEUE_STOP_RETRY,
    CLASS_APPROVAL_RACE,
    CLASS_BROWSER_CDP,
    CLASS_COMPUTER_USE,
    CLASS_LAYOUT_A11Y,
    CLASS_SEARCH,
    CLASS_RECOVERY,
    CLASS_GENERIC_REAL_USER,
)
CLASS_PRIORITY: Mapping[str, int] = {
    class_id: index for index, class_id in enumerate(TECHNIQUE_CLASSES)
}

_MOBILE_PLATFORMS = frozenset({"ios", "android"})


# ---------------------------------------------------------------------------
# Typed validation errors
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class TechniqueCardValidationError:
    """One typed card-schema violation."""

    code: str
    path: str
    message: str

    def to_dict(self) -> dict[str, str]:
        return {"code": self.code, "path": self.path, "message": self.message}


class TechniqueCardError(ValueError):
    """Raised by strict helpers when a card is not valid."""

    def __init__(self, errors: Sequence[TechniqueCardValidationError]) -> None:
        self.errors = list(errors)
        detail = "; ".join(f"{error.code}@{error.path}: {error.message}" for error in self.errors)
        super().__init__(f"invalid technique card: {detail}")


# ---------------------------------------------------------------------------
# Canonical class cards (§5 shape, §6 policy)
# ---------------------------------------------------------------------------


def _card(
    *,
    driver: str,
    method: str,
    identity: str,
    observation: Sequence[str],
    evidence: Sequence[str],
    screenshot_role: str,
    geometry: str = "dom-bounds",
) -> dict[str, Any]:
    return {
        "action": {
            "driver": driver,
            "method": method,
            "identity": identity,
        },
        "observation": list(observation),
        "evidence": list(evidence),
        "instrumentation": {"mode": INSTRUMENTATION_READ_ONLY},
        "visual": {
            "geometry": geometry,
            "screenshot": screenshot_role,
            "screenshotAuthority": "evidence-only",
        },
        "exceptions": {
            "coordinate-click": COORDINATE_EXCEPTION_FORBIDDEN,
        },
    }


def _build_class_cards() -> dict[str, dict[str, Any]]:
    return {
        CLASS_DESKTOP_MESSAGE_SEND: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_INPUT,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_DOM_AX_READBACK,
                OBS_RECEIVER_UI_READBACK,
                OBS_STATION_READBACK,
                OBS_INPUT_STATE_READBACK,
            ],
            evidence=[EVID_AX_TREE, EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_REQUIRED_FINAL_STATE,
        ),
        CLASS_MOBILE_CHAT: _card(
            driver=DRIVER_APPIUM,
            method=METHOD_REAL_INPUT,
            identity=IDENTITY_APPIUM_ACCESSIBILITY_ID,
            observation=[
                OBS_RECEIVER_UI_READBACK,
                OBS_STATION_READBACK,
                OBS_CROSS_CLIENT_HASH_READBACK,
            ],
            evidence=[EVID_AX_TREE, EVID_DEVICE_SCREENSHOT],
            screenshot_role=SHOT_REQUIRED_FAILURE_OR_FINAL,
        ),
        CLASS_TYPING: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_KEYSTROKE,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_TYPING_FRAME_READBACK,
                OBS_EVENT_FRAME_CAPTURE,
                OBS_RECEIVER_UI_READBACK,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_SUPPORTING_ONLY,
        ),
        CLASS_RECEIPTS: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_INPUT,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_RECEIPT_STATE_READBACK,
                OBS_EVENT_FRAME_CAPTURE,
                OBS_STATION_READBACK,
                OBS_RECEIVER_UI_READBACK,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_SUPPORTING_ONLY,
        ),
        CLASS_DRAFT_RESTORE: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_INPUT,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_DRAFT_HASH_READBACK,
                OBS_STORAGE_STATE_READBACK,
                OBS_STATION_ABSENCE_READBACK,
                OBS_DOM_AX_READBACK,
            ],
            evidence=[EVID_AX_TREE, EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_DIALOG_EVIDENCE,
        ),
        CLASS_CALL_PERMISSIONS: _card(
            driver=DRIVER_MACOS_AX_HID,
            method=METHOD_REAL_SYSTEM_SETTINGS,
            identity=IDENTITY_AX_IDENTIFIER,
            observation=[
                OBS_PERMISSION_READBACK,
                OBS_MEDIA_TRACK_READBACK,
                OBS_RESOURCE_STATE_READBACK,
            ],
            evidence=[EVID_AX_TREE, EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_PERMISSION_SURFACE,
            geometry="ax-frame",
        ),
        CLASS_CALL_FAILURE_CARD: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_CLICK,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_DOM_AX_READBACK,
                OBS_RESOURCE_STATE_READBACK,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_BEFORE_AFTER,
        ),
        CLASS_PHOTO_PICKER: _card(
            driver=DRIVER_OS_PICKER,
            method=METHOD_REAL_PICKER_SELECTION,
            identity=IDENTITY_OS_DIALOG_ELEMENT,
            observation=[
                OBS_ATTACHMENT_BYTES_READBACK,
                OBS_CROSS_CLIENT_HASH_READBACK,
                OBS_RECEIVER_DECODE_READBACK,
            ],
            evidence=[EVID_AX_TREE, EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_PICKER_EVIDENCE,
        ),
        CLASS_RECORDING: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_CLICK,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_PERMISSION_READBACK,
                OBS_AUDIO_EVIDENCE_READBACK,
                OBS_MEDIA_TRACK_READBACK,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT, EVID_AUDIO_ARTIFACT],
            screenshot_role=SHOT_UI_EVIDENCE,
        ),
        CLASS_FILE_SAVE: _card(
            driver=DRIVER_NATIVE_DIALOG,
            method=METHOD_REAL_DIALOG_ACTION,
            identity=IDENTITY_OS_DIALOG_ELEMENT,
            observation=[
                OBS_FILE_BYTES_READBACK,
                OBS_FILE_PATH_READBACK,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT, EVID_SAVED_FILE_ARTIFACT],
            screenshot_role=SHOT_DIALOG_EVIDENCE,
        ),
        CLASS_AGENT_TURN: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_INPUT,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_SSE_EVENT_CHAIN_CAPTURE,
                OBS_TURN_READBACK,
                OBS_STATION_READBACK,
                OBS_EVENT_FRAME_CAPTURE,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_RESULT_EVIDENCE,
        ),
        CLASS_QUEUE_STOP_RETRY: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_CLICK,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_QUEUE_DECISION_READBACK,
                OBS_STATION_READBACK,
                OBS_TURN_READBACK,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_STATE_EVIDENCE,
        ),
        CLASS_APPROVAL_RACE: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_CLICK,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_IDEMPOTENT_DECISION_READBACK,
                OBS_STATION_READBACK,
                OBS_EVENT_FRAME_CAPTURE,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_CONFLICT_EVIDENCE,
        ),
        CLASS_BROWSER_CDP: _card(
            driver=DRIVER_CDP_WEBDRIVER,
            method=METHOD_REAL_NAVIGATE,
            identity=IDENTITY_DATA_TESTID,
            observation=[
                OBS_NETWORK_WORKER_RECEIPT,
                OBS_DOM_AX_READBACK,
                OBS_EVENT_FRAME_CAPTURE,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_PAGE_EVIDENCE,
        ),
        CLASS_COMPUTER_USE: _card(
            driver=DRIVER_MACOS_AX_HID,
            method=METHOD_REAL_CLICK,
            identity=IDENTITY_AX_IDENTIFIER,
            observation=[
                OBS_WINDOW_AX_LINEAGE_READBACK,
                OBS_FILE_BYTES_READBACK,
                OBS_DOM_AX_READBACK,
                OBS_EVENT_FRAME_CAPTURE,
            ],
            evidence=[EVID_AX_TREE, EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_MIRROR_LAYOUT,
            geometry="ax-frame",
        ),
        CLASS_LAYOUT_A11Y: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_NAVIGATE,
            identity=IDENTITY_ARIA_ROLE_NAME,
            observation=[
                OBS_GEOMETRY_STYLE_READBACK,
                OBS_DOM_AX_READBACK,
            ],
            evidence=[EVID_AX_TREE, EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_REQUIRED_FOR_LAYOUT,
            geometry="computed-style-bounds",
        ),
        CLASS_SEARCH: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_INPUT,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_DOM_AX_READBACK,
                OBS_INDEX_READBACK,
                OBS_STATION_READBACK,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_RESULT_EVIDENCE,
        ),
        CLASS_RECOVERY: _card(
            driver=DRIVER_NATIVE_LIFECYCLE,
            method=METHOD_REAL_LIFECYCLE_ACTION,
            identity=IDENTITY_SEMANTIC_LABEL,
            observation=[
                OBS_PROCESS_STATE_READBACK,
                OBS_STORAGE_STATE_READBACK,
                OBS_STATION_READBACK,
                OBS_NETWORK_WORKER_RECEIPT,
            ],
            evidence=[EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_FAILURE_EVIDENCE,
        ),
        # Unknown material: strongest generic real-user card.  It never starts
        # from a screenshot or coordinate action.
        CLASS_GENERIC_REAL_USER: _card(
            driver=DRIVER_TAURI_WEBDRIVER,
            method=METHOD_REAL_CLICK,
            identity=IDENTITY_DATA_ACTION_ID,
            observation=[
                OBS_DOM_AX_READBACK,
                OBS_STATION_READBACK,
                OBS_EVENT_FRAME_CAPTURE,
            ],
            evidence=[EVID_AX_TREE, EVID_WINDOW_SCREENSHOT],
            screenshot_role=SHOT_SUPPORTING_ONLY,
        ),
    }


TECHNIQUE_CARDS: Mapping[str, dict[str, Any]] = _build_class_cards()


def technique_class_ids() -> tuple[str, ...]:
    return TECHNIQUE_CLASSES


def build_technique_card(technique_class: str, *, mobile: bool | None = None) -> dict[str, Any]:
    """Return a fresh, mutable copy of the canonical card for a class.

    ``mobile=True`` specializes the action owner for phone runtimes;
    ``mobile=False`` keeps the desktop/macOS specialization; ``None`` keeps the
    matrix canonical card.
    """
    if technique_class not in TECHNIQUE_CARDS:
        raise KeyError(f"unknown technique class: {technique_class}")
    card = copy.deepcopy(TECHNIQUE_CARDS[technique_class])
    if mobile is None:
        return card
    if mobile:
        _specialize_mobile(card, technique_class)
    else:
        _specialize_desktop(card, technique_class)
    return card


def _specialize_mobile(card: dict[str, Any], technique_class: str) -> None:
    action = card["action"]
    if technique_class in {
        CLASS_CALL_PERMISSIONS,
        CLASS_PHOTO_PICKER,
        CLASS_RECORDING,
        CLASS_RECOVERY,
        CLASS_COMPUTER_USE,
        CLASS_FILE_SAVE,
    }:
        # OS-owned surfaces stay with their OS driver but use the mobile
        # semantic identity where an Appium tree is available.
        if technique_class == CLASS_PHOTO_PICKER:
            action["driver"] = DRIVER_OS_PICKER
            action["identity"] = IDENTITY_APPIUM_ACCESSIBILITY_ID
            return
        if technique_class == CLASS_FILE_SAVE:
            action["driver"] = DRIVER_NATIVE_DIALOG
            action["method"] = METHOD_REAL_DIALOG_ACTION
            action["identity"] = IDENTITY_APPIUM_ACCESSIBILITY_ID
            return
        if technique_class == CLASS_CALL_PERMISSIONS:
            action["driver"] = DRIVER_APPIUM
            action["method"] = METHOD_REAL_DIALOG_ACTION
            action["identity"] = IDENTITY_APPIUM_ACCESSIBILITY_ID
            return
        if technique_class == CLASS_RECOVERY:
            action["driver"] = DRIVER_APPIUM
            action["method"] = METHOD_REAL_LIFECYCLE_ACTION
            action["identity"] = IDENTITY_APPIUM_ACCESSIBILITY_ID
            return
        if technique_class == CLASS_COMPUTER_USE:
            action["driver"] = DRIVER_APPIUM
            action["identity"] = IDENTITY_APPIUM_ACCESSIBILITY_ID
            return
    action["driver"] = DRIVER_APPIUM
    action["identity"] = IDENTITY_APPIUM_ACCESSIBILITY_ID
    if action["method"] == METHOD_REAL_CLICK:
        action["method"] = METHOD_REAL_TAP
    card["evidence"] = [
        EVID_DEVICE_SCREENSHOT if item == EVID_WINDOW_SCREENSHOT else item
        for item in card["evidence"]
    ]


def _specialize_desktop(card: dict[str, Any], technique_class: str) -> None:
    # Canonical cards are already desktop-first; only the generic fallback keeps
    # the strongest semantic WebDriver identity explicit.
    if technique_class == CLASS_MOBILE_CHAT:
        card["action"]["driver"] = DRIVER_TAURI_WEBDRIVER
        card["action"]["method"] = METHOD_REAL_INPUT
        card["action"]["identity"] = IDENTITY_DATA_ACTION_ID
        card["evidence"] = [
            EVID_WINDOW_SCREENSHOT if item == EVID_DEVICE_SCREENSHOT else item
            for item in card["evidence"]
        ]


# ---------------------------------------------------------------------------
# Deterministic rule-based classifier
# ---------------------------------------------------------------------------

# (class, strong phrases weight 3, weak terms weight 1).  Matching is
# case-insensitive substring matching over the normalized material text;
# Chinese phrases are matched literally.  Strong phrases are specific enough
# that generic words such as "发送"/"文件" do not dominate.
_CLASS_SIGNALS: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    (
        CLASS_DESKTOP_MESSAGE_SEND,
        (
            "message send", "消息发送", "真实输入发送", "发送消息",
            "direct-message", "direct message", "two-client", "two client",
            "双客户端", "双真实", "四方向", "message publishing",
            "single-station-two-client", "正文接收", "message id",
            "私聊/群聊", "双向正文", "真实输入", "发送与同",
        ),
        ("发送", "send", "message", "消息", "chat", "客户端"),
    ),
    (
        CLASS_MOBILE_CHAT,
        (
            "mobile chat", "移动端聊天", "手机聊天", "mobile-chat",
            "appium", "双向消息", "mobile conversation", "chat contacts",
        ),
        ("mobile", "ios", "android", "手机"),
    ),
    (
        CLASS_CALL_PERMISSIONS,
        (
            "call-permission", "call permission", "通话权限", "通话 tcc",
            "macos tcc", "tcc 授权", "真实 system settings", "真实 system settings",
            "系统设置", "system settings", "权限弹窗", "真实系统权限弹窗",
            "麦克风/摄像头权限", "通话授权", "call-permission-copy",
            "android/ios 真实系统权限", "真实系统权限", "permission runtime",
            "授权、拒绝", "授权/拒绝", "权限前置", "tcc 数据库",
        ),
        ("tcc", "permission", "权限", "麦克风", "摄像头", "microphone", "camera"),
    ),
    (
        CLASS_CALL_FAILURE_CARD,
        (
            "call-failure-card", "failure card", "失败卡片", "通话卡片",
            "call card", "挂断", "hangup", "卡片消失", "卡片生命周期",
            "失败卡", "关闭后立即消失",
        ),
        ("dismiss", "card", "卡片"),
    ),
    (
        CLASS_TYPING,
        (
            "typing", "输入中", "正在输入", "打字", "typing frame",
            "typing ui", "typing 真实帧", "typing-listener", "真实 typing",
        ),
        ("input", "输入框", "键盘输入"),
    ),
    (
        CLASS_RECEIPTS,
        (
            "receipt", "回执", "delivered/read", "delivered 回执",
            "已读", "read receipt", "delivery/read", "送达回执",
        ),
        ("delivered", "receipts", "签收"),
    ),
    (
        CLASS_DRAFT_RESTORE,
        (
            "draft-restore", "draft hash", "草稿", "未发送草稿",
            "restore 弹窗", "restore dialog", "草稿恢复", "draft-restore-dialog",
            "drafts-identity", "draft isolation", "草稿跨会话",
        ),
        ("draft", "restore", "恢复草稿"),
    ),
    (
        CLASS_PHOTO_PICKER,
        (
            "photo picker", "照片选择", "拍照", "相册", "照片/拍照",
            "photo-camera", "图片上传", "照片、拍照", "os picker",
            "文件选择器", "attachment preview", "附件预览", "photo/camera",
            "相册/拍照",
        ),
        ("照片", "拍照", "相机", "camera", "图片", "photo", "附件"),
    ),
    (
        CLASS_RECORDING,
        (
            "recording", "录音", "录制", "recorded voice", "voice recording",
            "audio bytes", "麦克风录音", "rich-media-recorded",
        ),
        ("record", "audio", "语音消息"),
    ),
    (
        CLASS_FILE_SAVE,
        (
            "file save", "save/share", "保存/分享", "原生保存", "另存",
            "文件保存", "file drop", "xdnd", "native dialog", "文件上传",
            "drive-write", "云盘写入", "文件/post", "合并转发",
            "确切成果版本", "真实字节", "saved bytes", "file-picker", "native file",
            "文件、post", "可打开产物", "文件/post/引用",
        ),
        ("保存", "下载", "导出", "文件", "字节", "bytes", "artifact", "云盘"),
    ),
    (
        CLASS_AGENT_TURN,
        (
            "agent turn", "agent-turn", "native-turn", "turn trace",
            "turn 过程", "流式回答", "流式发送", "streaming", "sse",
            "真实模型", "模型流", "model stream", "真实 provider",
            "agent-native-turn", "turn-cancellation", "turn readback",
            "模型回答", "真实模型选择", "continuous streaming",
        ),
        ("agent", "模型", "model", "turn", "对话", "流式"),
    ),
    (
        CLASS_QUEUE_STOP_RETRY,
        (
            "queue", "队列", "stop/retry", "stop current", "stop-all",
            "停止本轮", "全部、立即执行", "立即执行", "fifo", "retry",
            "重试", "暂停恢复", "stop-readback", "stop 后",
            "queue-stop", "stop/retry", "取消并读回", "持久取消",
            "queued", "run-now", "编辑/移除/排序/暂停",
        ),
        ("stop", "cancel", "取消", "暂停", "resume", "retry"),
    ),
    (
        CLASS_APPROVAL_RACE,
        (
            "approval", "审批", "澄清", "clarification", "dual-decision",
            "双端竞争", "竞相审批", "允许/拒绝", "allow/deny",
            "approval race", "approval-race", "双端竞争裁决",
            "approval-race", "幂等和双端竞争",
        ),
        ("approve", "授权决策", "race", "竞争"),
    ),
    (
        CLASS_BROWSER_CDP,
        (
            "cdp", "browser-cdp", "devtools", "opt-in-cdp",
            "chrome", "webview", "browser-opt-in", "cdp panel",
            "browser cdp",
        ),
        ("browser", "web", "navigation", "导航"),
    ),
    (
        CLASS_COMPUTER_USE,
        (
            "computer-use", "computer use", "corpstable", "l4：",
            "桌面操控", "computer_use", "computer-use-corpstable",
            "computer use stop", "computer-use-native",
        ),
        ("ax", "accessibility driver"),
    ),
    (
        CLASS_LAYOUT_A11Y,
        (
            "layout", "a11y", "accessibility", "无障碍", "voiceover",
            "talkback", "geometry", "几何", "computed style",
            "视觉时间线", "深浅色", "字号", "横屏", "多尺寸",
            "panel geometry", "ui-geometry", "视觉复核", "visual review",
            "原型检查", "原型十项", "十项检查", "layout-a11y",
            "480×480", "480x480", "几何对称", "ux-layout",
            "短屏", "键盘、主题", "i18n", "布局", "排版",
        ),
        ("ui", "界面", "面板", "视觉", "主题", "尺寸", "display"),
    ),
    (
        CLASS_SEARCH,
        (
            "search", "搜索", "global-search", "全局搜索",
            "device-search", "content-search", "locator", "精确 message locator",
            "搜索、",
        ),
        ("查找", "检索", "query"),
    ),
    (
        CLASS_RECOVERY,
        (
            "recovery", "recover", "sigkill", "kill-restart", "kill/restart",
            "background-kill", "kill-reopen", "reopen-cursor", "cursor reconcile",
            "reconcile", "杀进程", "正常退出/重启", "station stop", "station-stop",
            "停启", "stop-restart", "stop/restart", "崩溃恢复", "断线恢复",
            "断网", "历史收敛", "convergence", "幂等收敛", "后台恢复",
            "backup-restore", "backup restore", "备份/还原", "进程重启",
            "重启恢复", "重启与", "crash",
        ),
        ("恢复", "重启", "restart", "reopen", "restore", "retry", "reconnect", "重连", "故障", "kill"),
    ),
)

# Requirement type boosts (policy mapping from the ledger ``type`` field).
# Small corroborating boost: specific title/id phrases always outrank the
# coarse type label.
_TYPE_BOOSTS: Mapping[str, tuple[str, int]] = {
    "recovery": (CLASS_RECOVERY, 2),
    "permission": (CLASS_CALL_PERMISSIONS, 2),
    "media": (CLASS_PHOTO_PICKER, 1),
    "ux-layout": (CLASS_LAYOUT_A11Y, 2),
}

# A class needs at least one primary-intent strong signal (title/id weight 4)
# or equivalent corroboration to be selected; otherwise the generic strongest
# real-user card is used.  This keeps a single passing word inside a long
# assertion from hijacking the classification.
MIN_CLASS_CONFIDENCE = 4


def _normalize_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple, set)):
        return " ".join(_normalize_text(item) for item in value)
    return str(value).lower()


def _match_norm(value: str) -> str:
    """Normalize separators so id-style phrases match spaced prose.

    ``draft-restore`` and ``draft_restore`` both become ``draft restore``.
    """
    return re.sub(r"[-_/.]+", " ", value.lower())


def _phrase_in(needle: str, haystack: str) -> bool:
    """Match a normalized phrase.

    ASCII tokens use word boundaries so short ids such as ``sse`` do not match
    inside ``assertion``; CJK phrases remain literal substrings.
    """
    normalized_needle = _match_norm(needle)
    if not normalized_needle:
        return False
    if re.search(r"[一-鿿]", normalized_needle):
        return normalized_needle in haystack
    pattern = r"(?<![a-z0-9])" + re.escape(normalized_needle) + r"(?![a-z0-9])"
    return re.search(pattern, haystack) is not None


def build_classification_text(
    requirement: Mapping[str, Any] | None = None,
    *,
    title: str = "",
    assertions: Sequence[Any] = (),
    requirement_id: str = "",
    notes: str = "",
    gate_ids: Sequence[str] = (),
    gate_descriptions: Sequence[str] = (),
    extra: str = "",
    include_metadata: bool = True,
    include_links: bool = True,
) -> str:
    """Compose the deterministic lower-case material text used by the rules."""
    parts: list[str] = []
    if requirement is not None:
        parts.append(_normalize_text(requirement.get("id")))
        parts.append(_normalize_text(requirement.get("title")))
        parts.append(_normalize_text(requirement.get("notes")))
        parts.append(_normalize_text(requirement.get("assertions")))
        links = requirement.get("links")
        if include_links and isinstance(links, Mapping):
            parts.append(_normalize_text(links.get("gateIds")))
            parts.append(_normalize_text(links.get("featureIds")))
        if include_metadata:
            parts.append(_normalize_text(requirement.get("type")))
            parts.append(_normalize_text(requirement.get("domain")))
    parts.extend(
        _normalize_text(item)
        for item in (title, assertions, requirement_id, notes, gate_ids, gate_descriptions, extra)
    )
    return " \n ".join(part for part in parts if part)


@dataclass(frozen=True)
class TechniqueResolution:
    technique_class: str
    card: dict[str, Any]
    score: int
    matched_signals: tuple[str, ...]
    mobile: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "techniqueClass": self.technique_class,
            "techniqueCard": self.card,
            "score": self.score,
            "matchedSignals": list(self.matched_signals),
            "mobile": self.mobile,
        }


def _platforms_from(requirement: Mapping[str, Any] | None, platforms: Sequence[str]) -> set[str]:
    values = set(platforms or ())
    if requirement is not None:
        raw = requirement.get("platforms")
        if isinstance(raw, Sequence) and not isinstance(raw, (str, bytes)):
            values.update(str(item) for item in raw)
    return {value.lower() for value in values if isinstance(value, str)}


def _gate_platform_signal(
    gate_ids: Sequence[str],
    gates: Mapping[str, Mapping[str, Any]] | None,
) -> bool:
    """Return True when resolved gates clearly target a mobile runtime."""
    if not gates:
        return False
    for gate_id in gate_ids:
        gate = gates.get(gate_id)
        if not isinstance(gate, Mapping):
            continue
        blob = " ".join(
            [
                str(gate_id),
                str(gate.get("environment", "")),
                str(gate.get("description", "")),
                " ".join(str(cell) for cell in gate.get("requiredRuntimeCells", ()) or ()),
            ]
        ).lower()
        if any(token in blob for token in ("mobile", "appium", "android", "ios", "simulator")):
            return True
    return False


def classify_technique_class(
    requirement: Mapping[str, Any] | None = None,
    gates: Mapping[str, Mapping[str, Any]] | None = None,
    *,
    title: str = "",
    assertions: Sequence[Any] = (),
    requirement_id: str = "",
    notes: str = "",
    platforms: Sequence[str] = (),
    gate_ids: Sequence[str] = (),
    gate_descriptions: Sequence[str] = (),
) -> str:
    """Return the deterministic function-class id for requirement material."""
    return classify_technique(
        requirement,
        gates,
        title=title,
        assertions=assertions,
        requirement_id=requirement_id,
        notes=notes,
        platforms=platforms,
        gate_ids=gate_ids,
        gate_descriptions=gate_descriptions,
    ).technique_class


def classify_technique(
    requirement: Mapping[str, Any] | None = None,
    gates: Mapping[str, Mapping[str, Any]] | None = None,
    *,
    title: str = "",
    assertions: Sequence[Any] = (),
    requirement_id: str = "",
    notes: str = "",
    platforms: Sequence[str] = (),
    gate_ids: Sequence[str] = (),
    gate_descriptions: Sequence[str] = (),
) -> TechniqueResolution:
    """Classify material and build the resolved (platform-specialized) card."""
    resolved_gate_ids = list(gate_ids)
    resolved_descriptions = list(gate_descriptions)
    if requirement is not None:
        if not resolved_gate_ids:
            links = requirement.get("links")
            if isinstance(links, Mapping) and isinstance(links.get("gateIds"), Sequence):
                resolved_gate_ids = [str(item) for item in links["gateIds"]]
        if not resolved_descriptions and gates:
            resolved_descriptions = [
                str(gates[gid].get("description", ""))
                for gid in resolved_gate_ids
                if isinstance(gates.get(gid), Mapping)
            ]

    # Signal tiers: the title states primary intent (highest weight); id, notes
    # and assertions corroborate; gate ids are concise semantic hints; long gate
    # descriptions only corroborate and never create a class on their own.
    def field(value: Any) -> str:
        return _normalize_text(value)

    title_parts = [field(title)]
    id_parts = [field(requirement_id)]
    detail_parts: list[str] = []
    if requirement is not None:
        title_parts.append(field(requirement.get("title")))
        id_parts.append(field(requirement.get("id")))
        detail_parts.extend(
            field(requirement.get(key)) for key in ("notes", "assertions")
        )
    detail_parts.extend(field(value) for value in (notes, assertions))
    title_text = _match_norm(" ".join(part for part in title_parts if part))
    id_text = _match_norm(" ".join(part for part in id_parts if part))
    detail_text = _match_norm(" ".join(part for part in detail_parts if part))
    gate_id_text = _match_norm(" ".join(resolved_gate_ids))
    gate_desc_text = _match_norm(" ".join(resolved_descriptions))

    scores: dict[str, int] = {class_id: 0 for class_id in TECHNIQUE_CLASSES}
    weak_scores: dict[str, int] = {class_id: 0 for class_id in TECHNIQUE_CLASSES}
    matched: dict[str, list[str]] = {class_id: [] for class_id in TECHNIQUE_CLASSES}

    def distinct_hits(phrases: Sequence[str], norm_text: str) -> list[str]:
        seen: set[str] = set()
        hits: list[str] = []
        for phrase in phrases:
            needle = _match_norm(phrase)
            if needle in seen:
                continue
            seen.add(needle)
            if _phrase_in(phrase, norm_text):
                hits.append(phrase)
        return hits

    def score_scope(norm_text: str, strong_weight: int, *, count_weak: bool) -> None:
        for class_id, strong, weak in _CLASS_SIGNALS:
            for phrase in distinct_hits(strong, norm_text):
                scores[class_id] += strong_weight
                if strong_weight >= 3:
                    matched[class_id].append(phrase)
            if count_weak:
                for term in distinct_hits(weak, norm_text):
                    weak_scores[class_id] += 1
                    if strong_weight >= 3:
                        matched[class_id].append(term)

    # Title and canonical id are primary intent signals; assertions/notes are
    # corroboration only, so a passing keyword in a long assertion cannot by
    # itself select a technique class.
    score_scope(title_text, strong_weight=4, count_weak=True)
    score_scope(id_text, strong_weight=4, count_weak=False)
    score_scope(detail_text, strong_weight=2, count_weak=True)
    score_scope(gate_id_text, strong_weight=2, count_weak=False)
    # Descriptions are noisy long text: they may corroborate a class that the
    # requirement or gate id already supports, but never create one alone.
    desc_bonus: dict[str, int] = {class_id: 0 for class_id in TECHNIQUE_CLASSES}
    for class_id, strong, _weak in _CLASS_SIGNALS:
        if distinct_hits(strong, gate_desc_text):
            desc_bonus[class_id] = 1

    req_type = ""
    if requirement is not None:
        req_type = str(requirement.get("type") or "").lower()
    if req_type in _TYPE_BOOSTS:
        boosted_class, boost = _TYPE_BOOSTS[req_type]
        scores[boosted_class] += boost

    platform_set = _platforms_from(requirement, platforms)
    mobile_gate = _gate_platform_signal(resolved_gate_ids, gates)
    mobile_only = bool(platform_set & _MOBILE_PLATFORMS) and not (platform_set & {"desktop"})
    mobile = mobile_only or (mobile_gate and not platform_set & {"desktop"})

    # Chat-send family platform resolution.  The two rows are platform variants
    # of the same function; platform evidence decides the stronger owner.
    if scores[CLASS_DESKTOP_MESSAGE_SEND] or scores[CLASS_MOBILE_CHAT]:
        family_score = max(scores[CLASS_DESKTOP_MESSAGE_SEND], scores[CLASS_MOBILE_CHAT])
        if mobile:
            scores[CLASS_MOBILE_CHAT] = max(scores[CLASS_MOBILE_CHAT], family_score) + 4
        elif platform_set & {"desktop"} or not platform_set:
            scores[CLASS_DESKTOP_MESSAGE_SEND] += 2

    # Weak corroboration is capped and only relevant where a strong signal or a
    # type/domain boost already supports the class.
    supported = {class_id for class_id in TECHNIQUE_CLASSES if scores[class_id] > 0}
    final_scores = {
        class_id: (
            scores[class_id]
            + (min(weak_scores[class_id], 2) if class_id in supported else 0)
            + (desc_bonus[class_id] if class_id in supported else 0)
        )
        for class_id in TECHNIQUE_CLASSES
    }

    # Select max score; ties follow matrix order (smallest priority index).
    best_class = min(
        TECHNIQUE_CLASSES,
        key=lambda class_id: (-final_scores[class_id], CLASS_PRIORITY[class_id]),
    )
    if final_scores[best_class] < MIN_CLASS_CONFIDENCE:
        best_class = CLASS_GENERIC_REAL_USER

    card = build_technique_card(best_class, mobile=mobile)
    signals = tuple(dict.fromkeys(matched[best_class]))
    return TechniqueResolution(
        technique_class=best_class,
        card=card,
        score=final_scores[best_class],
        matched_signals=signals,
        mobile=mobile,
    )


# ---------------------------------------------------------------------------
# Card validation
# ---------------------------------------------------------------------------

_REQUIRED_SLOTS = ("action", "observation", "evidence", "instrumentation", "visual", "exceptions")


def _error(code: str, path: str, message: str) -> TechniqueCardValidationError:
    return TechniqueCardValidationError(code=code, path=path, message=message)


def validate_technique_card(card: Any) -> list[TechniqueCardValidationError]:
    """Validate a §5 card against the registry.

    Returns a list of typed errors; an empty list means the card is valid.
    """
    errors: list[TechniqueCardValidationError] = []
    if not isinstance(card, Mapping):
        return [_error("CARD_NOT_OBJECT", "$", "technique card must be a JSON object")]

    for slot in _REQUIRED_SLOTS:
        if slot not in card:
            errors.append(_error("MISSING_SLOT", f"$.{slot}", f"missing required slot '{slot}'"))
    if errors and any(slot not in card for slot in ("action", "observation")):
        # Without the core slots further checks would be meaningless.
        return errors

    action = card.get("action")
    if not isinstance(action, Mapping):
        errors.append(_error("INVALID_SLOT_TYPE", "$.action", "action must be an object"))
    else:
        driver = action.get("driver")
        if not isinstance(driver, str) or not driver.strip():
            errors.append(_error("MISSING_SLOT", "$.action.driver", "action.driver is required"))
        elif driver not in DRIVER_IDS:
            errors.append(_error("UNKNOWN_DRIVER", "$.action.driver", f"unknown driver id '{driver}'"))
        elif driver in SCREENSHOT_IDS:
            errors.append(
                _error(
                    "SCREENSHOT_AS_ACTION_AUTHORITY",
                    "$.action.driver",
                    "screenshot id cannot be the action driver",
                )
            )
        method = action.get("method")
        if not isinstance(method, str) or not method.strip():
            errors.append(_error("MISSING_SLOT", "$.action.method", "action.method is required"))
        elif method not in METHOD_IDS:
            errors.append(_error("UNKNOWN_METHOD", "$.action.method", f"unknown method id '{method}'"))
        identity = action.get("identity")
        if not isinstance(identity, str) or not identity.strip():
            errors.append(_error("MISSING_SLOT", "$.action.identity", "action.identity is required"))
        elif identity not in IDENTITY_IDS:
            errors.append(
                _error("UNKNOWN_IDENTITY", "$.action.identity", f"unknown identity id '{identity}'")
            )
        # Screenshot ids must never appear anywhere in the action authority.
        for key, value in action.items():
            if isinstance(value, str) and value in SCREENSHOT_IDS:
                errors.append(
                    _error(
                        "SCREENSHOT_AS_ACTION_AUTHORITY",
                        f"$.action.{key}",
                        "screenshot technique cannot authorize the action",
                    )
                )
            if isinstance(value, str) and "coordinate" in value.lower():
                errors.append(
                    _error(
                        "COORDINATE_ACTION_FORBIDDEN",
                        f"$.action.{key}",
                        "coordinate-based interaction is forbidden as proof authority",
                    )
                )

    observation = card.get("observation")
    if not isinstance(observation, list):
        errors.append(_error("INVALID_SLOT_TYPE", "$.observation", "observation must be a list"))
    else:
        if not observation:
            errors.append(_error("EMPTY_SLOT", "$.observation", "at least one observation is required"))
        seen: set[str] = set()
        for index, item in enumerate(observation):
            path = f"$.observation[{index}]"
            if not isinstance(item, str) or not item.strip():
                errors.append(_error("INVALID_TECHNIQUE_ID", path, "observation id must be a non-empty string"))
                continue
            if item in seen:
                errors.append(_error("DUPLICATE_TECHNIQUE_ID", path, f"duplicate observation id '{item}'"))
            seen.add(item)
            if item not in OBSERVATION_IDS:
                errors.append(_error("UNKNOWN_OBSERVATION_ID", path, f"unknown observation id '{item}'"))

    evidence = card.get("evidence")
    if not isinstance(evidence, list):
        errors.append(_error("INVALID_SLOT_TYPE", "$.evidence", "evidence must be a list"))
    else:
        if not evidence:
            errors.append(_error("EMPTY_SLOT", "$.evidence", "at least one evidence id is required"))
        seen_evidence: set[str] = set()
        for index, item in enumerate(evidence):
            path = f"$.evidence[{index}]"
            if not isinstance(item, str) or not item.strip():
                errors.append(_error("INVALID_TECHNIQUE_ID", path, "evidence id must be a non-empty string"))
                continue
            if item in seen_evidence:
                errors.append(_error("DUPLICATE_TECHNIQUE_ID", path, f"duplicate evidence id '{item}'"))
            seen_evidence.add(item)
            if item not in EVIDENCE_IDS:
                errors.append(_error("UNKNOWN_EVIDENCE_ID", path, f"unknown evidence id '{item}'"))
        # Screenshots belong to evidence only; the action check above plus this
        # registry separation keeps the hierarchy explicit.
        if any(item in SCREENSHOT_IDS for item in evidence):
            pass

    instrumentation = card.get("instrumentation")
    if not isinstance(instrumentation, Mapping):
        errors.append(_error("INVALID_SLOT_TYPE", "$.instrumentation", "instrumentation must be an object"))
    elif instrumentation.get("mode") != INSTRUMENTATION_READ_ONLY:
        errors.append(
            _error(
                "INVALID_INSTRUMENTATION_MODE",
                "$.instrumentation.mode",
                f"instrumentation mode must be '{INSTRUMENTATION_READ_ONLY}'",
            )
        )

    visual = card.get("visual")
    if not isinstance(visual, Mapping):
        errors.append(_error("INVALID_SLOT_TYPE", "$.visual", "visual must be an object"))
    else:
        role = visual.get("screenshot")
        if not isinstance(role, str) or not role.strip():
            errors.append(_error("MISSING_SLOT", "$.visual.screenshot", "visual.screenshot role is required"))
        elif role not in SCREENSHOT_ROLES:
            errors.append(_error("UNKNOWN_SCREENSHOT_ROLE", "$.visual.screenshot", f"unknown screenshot role '{role}'"))
        authority = visual.get("screenshotAuthority")
        if authority is not None and authority != "evidence-only":
            errors.append(
                _error(
                    "SCREENSHOT_AUTHORITY_INVALID",
                    "$.visual.screenshotAuthority",
                    "screenshot authority must be 'evidence-only'",
                )
            )

    exceptions = card.get("exceptions")
    if not isinstance(exceptions, Mapping):
        errors.append(_error("INVALID_SLOT_TYPE", "$.exceptions", "exceptions must be an object"))
    elif exceptions.get("coordinate-click") != COORDINATE_EXCEPTION_FORBIDDEN:
        errors.append(
            _error(
                "COORDINATE_EXCEPTION_INVALID",
                "$.exceptions.coordinate-click",
                f"coordinate-click must be '{COORDINATE_EXCEPTION_FORBIDDEN}'",
            )
        )

    return errors


def is_valid_technique_card(card: Any) -> bool:
    return not validate_technique_card(card)


def assert_valid_technique_card(card: Any) -> None:
    errors = validate_technique_card(card)
    if errors:
        raise TechniqueCardError(errors)


def known_technique_id(technique_id: str) -> bool:
    return technique_id in TECHNIQUE_IDS


# ---------------------------------------------------------------------------
# Small text helpers reused by the planner
# ---------------------------------------------------------------------------

_PROCESS_MARKER = re.compile(
    r"process/evidence/merge-governance|not a user-facing feature recipe",
    re.IGNORECASE,
)
_PROCESS_KEYWORDS = (
    "merge-conflict", "merge-adjudication", "merge conflict", "合并冲突", "合并裁决",
    "denominator", "结构分母", "结构冻结",
    "evidence-binding", "证据绑定", "formal-evidence",
    "full-frontend-gates", "全量前端门禁", "完整计数",
    "standards-adjudication", "标准逐项裁决",
    "requirement-change", "重新生成", "contracts-regeneration",
    "regression-guardrails", "回归护栏",
    "manifest-scope", "owner-boundary",
)
_PROTOTYPE_RE = re.compile(r"(?:^|[\s.\-])prototype(?:[\s.\-]|$)|原型")
_PROTOTYPE_PROCESS_TERMS = (
    "检查", "复跑", "复核", "build", "guard", "准入", "矩阵", "视觉", "review", "ten-checks",
)


def is_process_or_evidence_item(requirement: Mapping[str, Any]) -> bool:
    """Detect merge/evidence/denominator/prototype-process governance material.

    The ledger itself labels process items with the
    ``[mapping] process/evidence/merge-governance item`` note; keyword rules
    catch equivalent items that lack the marker.  This is classification for
    planning, not a judgment that the underlying check is worthless.
    """
    text = build_classification_text(requirement)
    if _PROCESS_MARKER.search(text):
        return True
    if any(keyword in text for keyword in _PROCESS_KEYWORDS):
        return True
    requirement_id = str(requirement.get("id") or "").lower()
    title = str(requirement.get("title") or "")
    if "prototype" in requirement_id:
        return True
    if _PROTOTYPE_RE.search(title) and any(term in text for term in _PROTOTYPE_PROCESS_TERMS):
        return True
    return False


def is_external_credential_required(requirement: Mapping[str, Any]) -> bool:
    """Detect external-account/credential material (Lark / JAuth)."""
    text = build_classification_text(requirement)
    return bool(re.search(r"lark|jauth|飞书", text, re.IGNORECASE))
