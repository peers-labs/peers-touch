"""Synthetic self-tests for the technique registry, classifier and validator.

No hosts, Gates or product data are touched: every classification input is a
small in-memory requirement dict.  The real ledger compatibility test lives in
``test_material_planner.py``.
"""

from __future__ import annotations

import copy
import unittest

from tooling.acceptance.core.technique_cards import (
    COORDINATE_EXCEPTION_FORBIDDEN,
    DRIVER_IDS,
    IDENTITY_APPIUM_ACCESSIBILITY_ID,
    IDENTITY_IDS,
    OBSERVATION_IDS,
    EVIDENCE_IDS,
    SCREENSHOT_IDS,
    TECHNIQUE_CLASSES,
    TECHNIQUE_IDS,
    TechniqueCardError,
    assert_valid_technique_card,
    build_technique_card,
    classify_technique,
    classify_technique_class,
    validate_technique_card,
)

# The exact §5 example from acceptance-process.md must validate.
DESIGN_EXAMPLE_CARD = {
    "action": {
        "driver": "tauri-webdriver",
        "method": "real-click",
        "identity": "data-action-id",
    },
    "observation": ["dom-accessibility-readback", "station-readback", "event-frame-capture"],
    "evidence": ["ax-tree", "window-screenshot"],
    "instrumentation": {"mode": "read-only"},
    "visual": {"geometry": "dom-bounds", "screenshot": "required-for-layout"},
    "exceptions": {"coordinate-click": "forbidden-unless-semantic-unavailable"},
}


def requirement(title: str, **kwargs) -> dict:
    payload = {
        "id": kwargs.pop("requirement_id", "requirement.synthetic.case"),
        "title": title,
        "domain": kwargs.pop("domain", "chat"),
        "type": kwargs.pop("type", "functional"),
        "priority": "P1",
        "mappingStatus": "mapped",
        "platforms": kwargs.pop("platforms", ["desktop"]),
        "assertions": kwargs.pop("assertions", []),
        "links": {},
    }
    payload.update(kwargs)
    return payload


class TechniqueRegistryTests(unittest.TestCase):
    def test_required_design_ids_are_registered(self) -> None:
        for driver in (
            "tauri-webdriver",
            "appium",
            "macos-ax-hid",
            "cdp-webdriver",
            "native-dialog-driver",
        ):
            self.assertIn(driver, DRIVER_IDS)
        for technique_id in (
            "station-readback",
            "event-frame-capture",
            "dom-accessibility-readback",
            "ax-tree",
            "window-screenshot",
        ):
            self.assertIn(technique_id, TECHNIQUE_IDS)

    def test_every_matrix_class_has_a_valid_card(self) -> None:
        self.assertEqual(len(TECHNIQUE_CLASSES), 19)
        for technique_class in TECHNIQUE_CLASSES:
            with self.subTest(technique_class=technique_class):
                card = build_technique_card(technique_class)
                errors = validate_technique_card(card)
                self.assertEqual(errors, [], [error.to_dict() for error in errors])

    def test_design_section5_example_validates(self) -> None:
        self.assertEqual(validate_technique_card(DESIGN_EXAMPLE_CARD), [])
        assert_valid_technique_card(DESIGN_EXAMPLE_CARD)

    def test_build_card_returns_independent_copy(self) -> None:
        first = build_technique_card("typing")
        second = build_technique_card("typing")
        self.assertEqual(first, second)
        first["action"]["driver"] = "mutated"
        self.assertNotEqual(build_technique_card("typing")["action"]["driver"], "mutated")
        self.assertNotIn("mutated", DRIVER_IDS)


class CardValidationTests(unittest.TestCase):
    def test_unknown_driver_is_typed_error(self) -> None:
        card = copy.deepcopy(DESIGN_EXAMPLE_CARD)
        card["action"]["driver"] = "coordinate-mouse-driver"
        errors = validate_technique_card(card)
        codes = {error.code for error in errors}
        self.assertIn("UNKNOWN_DRIVER", codes)
        self.assertTrue(any(error.path == "$.action.driver" for error in errors))
        with self.assertRaises(TechniqueCardError):
            assert_valid_technique_card(card)

    def test_unknown_observation_and_evidence_ids(self) -> None:
        card = copy.deepcopy(DESIGN_EXAMPLE_CARD)
        card["observation"].append("magic-eye-readback")
        card["evidence"].append("polaroid-evidence")
        errors = validate_technique_card(card)
        codes = {error.code for error in errors}
        self.assertIn("UNKNOWN_OBSERVATION_ID", codes)
        self.assertIn("UNKNOWN_EVIDENCE_ID", codes)

    def test_missing_required_slot(self) -> None:
        card = copy.deepcopy(DESIGN_EXAMPLE_CARD)
        del card["exceptions"]
        errors = validate_technique_card(card)
        self.assertIn("MISSING_SLOT", {error.code for error in errors})

    def test_invalid_instrumentation_mode(self) -> None:
        card = copy.deepcopy(DESIGN_EXAMPLE_CARD)
        card["instrumentation"]["mode"] = "mutating"
        errors = validate_technique_card(card)
        self.assertIn("INVALID_INSTRUMENTATION_MODE", {e.code for e in errors})

    def test_screenshot_driver_rejected(self) -> None:
        card = copy.deepcopy(DESIGN_EXAMPLE_CARD)
        card["action"]["driver"] = "window-screenshot"
        errors = validate_technique_card(card)
        self.assertIn("UNKNOWN_DRIVER", {e.code for e in errors})

    def test_coordinate_exception_must_be_forbidden(self) -> None:
        card = copy.deepcopy(DESIGN_EXAMPLE_CARD)
        card["exceptions"]["coordinate-click"] = "allowed"
        errors = validate_technique_card(card)
        self.assertIn("COORDINATE_EXCEPTION_INVALID", {e.code for e in errors})


class TechniqueHierarchyInvariantsTests(unittest.TestCase):
    def test_screenshots_are_evidence_only_for_every_card(self) -> None:
        for technique_class in TECHNIQUE_CLASSES:
            for mobile in (None, True, False):
                card = build_technique_card(technique_class, mobile=mobile)
                self.assertNotIn(
                    card["action"]["driver"], SCREENSHOT_IDS,
                    msg=f"{technique_class} action driver must not be a screenshot id",
                )
                self.assertNotIn(
                    card["action"]["method"], SCREENSHOT_IDS,
                )
                for screenshot_id in SCREENSHOT_IDS:
                    self.assertNotIn(screenshot_id, card["action"].values())
                self.assertEqual(card["visual"]["screenshotAuthority"], "evidence-only")
                # Screenshot ids may appear only in the evidence slot.
                for screenshot_id in SCREENSHOT_IDS:
                    if screenshot_id in card["evidence"]:
                        self.assertNotIn(screenshot_id, card["observation"])

    def test_coordinate_click_forbidden_on_every_card(self) -> None:
        for technique_class in TECHNIQUE_CLASSES:
            card = build_technique_card(technique_class)
            self.assertEqual(
                card["exceptions"]["coordinate-click"],
                COORDINATE_EXCEPTION_FORBIDDEN,
            )
            self.assertFalse(any("coordinate" in driver for driver in DRIVER_IDS))

    def test_all_registry_ids_are_consistent(self) -> None:
        for driver in DRIVER_IDS:
            self.assertIn(driver, TECHNIQUE_IDS)
        for observation in OBSERVATION_IDS:
            self.assertIn(observation, TECHNIQUE_IDS)
        for evidence in EVIDENCE_IDS:
            self.assertIn(evidence, TECHNIQUE_IDS)
        for identity in IDENTITY_IDS:
            self.assertTrue(identity)


class ClassifierMatrixTests(unittest.TestCase):
    """One synthetic signal set per §6 matrix row."""

    def assert_class(self, title: str, expected: str, **kwargs) -> None:
        record = requirement(title, **kwargs)
        actual = classify_technique_class(record)
        self.assertEqual(actual, expected, msg=f"title={title!r}")

    def test_matrix_rows(self) -> None:
        self.assert_class(
            "Desktop 真实输入发送私聊消息并接收同 message ID 正文",
            "desktop-message-send",
            platforms=["desktop"],
        )
        self.assert_class(
            "Mobile chat Appium semantic tap/input and receiver hash",
            "mobile-chat",
            platforms=["ios", "android"],
        )
        self.assert_class("typing 真实帧监听必须先于输入", "typing")
        self.assert_class("delivered/read receipt 回执真实出现", "receipts")
        self.assert_class("未发送草稿 Restore 弹窗与 draft hash 一致", "draft-restore")
        self.assert_class("通话权限 TCC 授权必须走真实 System Settings", "call-permissions")
        self.assert_class("call failure card 失败卡片真实关闭后消失", "call-failure-card")
        self.assert_class("照片拍照相册选择与 attachment bytes hash", "photo-picker")
        self.assert_class("录音 recording audio bytes 与播放", "recording")
        self.assert_class("原生保存/分享 file save exact bytes and path", "file-save")
        self.assert_class("真实模型流式 SSE agent turn 与 Turn readback", "agent-turn")
        self.assert_class("queue FIFO stop retry 队列停止重试读回", "queue-stop-retry")
        self.assert_class("approval 审批 clarification 双端竞争 allow/deny", "approval-race")
        self.assert_class("CDP browser navigation network receipt", "browser-cdp")
        self.assert_class("computer-use corpstable L4 AX window lineage", "computer-use")
        self.assert_class("layout geometry a11y VoiceOver 几何与 computed style", "layout-a11y")
        self.assert_class("global search 全局搜索结果与 index readback", "search")
        self.assert_class("SIGKILL 杀进程重启 recovery reconcile 状态恢复", "recovery")

    def test_unknown_material_falls_back_to_generic_real_user(self) -> None:
        record = requirement("some unrelated governance checklist about colors")
        resolution = classify_technique(record)
        self.assertEqual(resolution.technique_class, "generic-real-user")
        self.assertEqual(resolution.card["action"]["driver"], "tauri-webdriver")
        self.assertEqual(validate_technique_card(resolution.card), [])

    def test_strongest_technique_precedence_over_screenshot_coordinate_hints(self) -> None:
        # The material mentions screenshots and coordinates, but the resolver
        # must still choose a semantic real-input technique, never coordinate.
        record = requirement(
            "Use screenshot and coordinate click at 100,200 to send the message "
            "via data-action-id semantic control",
            assertions=["capture window-screenshot", "click coordinate fallback"],
        )
        resolution = classify_technique(record)
        self.assertNotIn(resolution.card["action"]["driver"], SCREENSHOT_IDS)
        self.assertNotIn("coordinate", resolution.card["action"]["driver"])
        self.assertEqual(
            resolution.card["exceptions"]["coordinate-click"],
            COORDINATE_EXCEPTION_FORBIDDEN,
        )
        errors = validate_technique_card(resolution.card)
        self.assertEqual(errors, [])

    def test_specific_typing_signal_outranks_generic_send(self) -> None:
        record = requirement(
            "typing 帧先于输入：监听必须先于键盘输入，可见真实 typing UI",
            platforms=["desktop"],
        )
        self.assertEqual(classify_technique_class(record), "typing")

    def test_mobile_only_material_specializes_to_appium(self) -> None:
        record = requirement(
            "Mobile chat semantic input with receiver readback",
            platforms=["ios", "android"],
        )
        resolution = classify_technique(record)
        self.assertEqual(resolution.technique_class, "mobile-chat")
        self.assertEqual(resolution.card["action"]["driver"], "appium")
        self.assertEqual(
            resolution.card["action"]["identity"],
            IDENTITY_APPIUM_ACCESSIBILITY_ID,
        )
        self.assertTrue(resolution.mobile)

    def test_desktop_material_keeps_tauri_driver(self) -> None:
        record = requirement(
            "Desktop message send with real input and receiver readback",
            platforms=["desktop"],
        )
        resolution = classify_technique(record)
        self.assertEqual(resolution.card["action"]["driver"], "tauri-webdriver")
        self.assertFalse(resolution.mobile)


if __name__ == "__main__":
    unittest.main(verbosity=2)
