"""Source tests for the authored and receiver-visible readback oracle."""

import unittest
from unittest.mock import Mock

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.mobile.simulator_e2e import SimulatorAppiumSession
from tooling.acceptance.gates.mobile.moments_cutover import (
    assert_public_composer_signed,
    open_mobile_moments_scope,
)


class MomentsCutoverTests(unittest.TestCase):
    def setUp(self) -> None:
        self.gate = Mock()
        self.sender = Mock()
        self.receiver = Mock()
        self.post = {"postId": "42", "authorPtid": "ptid:alice", "text": "run-public"}
        self.capture = Mock(return_value={"path": "native-receiver.png"})

    def run_cutover(self, posts: list | None) -> dict:
        self.sender.call_action.side_effect = lambda name, *_: (
            {"posts": posts} if name == "moments.feed.read" else None
        )
        return assert_public_composer_signed(
            self.gate, self.sender, self.receiver, "ptid:alice", "run-public",
            capture_receiver=self.capture,
        )

    def test_original_ui_requires_matching_sender_and_receiver_readback(self) -> None:
        result = self.run_cutover([self.post])
        self.assertEqual(result["publicPostId"], "42")
        self.gate._wait_post_visible.assert_called_once_with(self.receiver, "42", "run-public")
        self.capture.assert_called_once_with()
        self.assertNotIn("moments.publish", [c.args[0] for c in self.sender.call_action.call_args_list])

    def test_wrong_author_or_duplicate_is_not_a_success(self) -> None:
        for posts in (None, [], [{**self.post, "authorPtid": "ptid:bob"}], [self.post, self.post]):
            with self.subTest(posts=posts), self.assertRaisesRegex(GateError, "exactly one"):
                self.run_cutover(posts)
        self.gate._wait_post_visible.assert_not_called()

    def test_receiver_failure_keeps_the_oracle_failed(self) -> None:
        self.gate._wait_post_visible.side_effect = GateError("not received")
        with self.assertRaisesRegex(GateError, "not received"):
            self.run_cutover([self.post])
        self.capture.assert_not_called()

    def test_native_receiver_uses_its_original_capture_owner(self) -> None:
        self.receiver = Mock(spec=SimulatorAppiumSession)
        result = self.run_cutover([self.post])
        self.capture.assert_called_once_with()
        self.assertEqual(result["publicReceiverScreenshot"], {"path": "native-receiver.png"})

    def test_receiver_capture_failure_does_not_publish_success(self) -> None:
        self.capture.side_effect = GateError("native screenshot unavailable")
        with self.assertRaisesRegex(GateError, "native screenshot unavailable"):
            self.run_cutover([self.post])

    def test_scope_selection_opens_menu_before_toggle_and_requires_readback(self) -> None:
        self.gate._wait_ui_attribute_value.return_value = "home"
        open_mobile_moments_scope(self.gate, self.receiver, "explore")
        self.assertEqual([call.args[1] for call in self.gate._click_ui.call_args_list], [
            '.mobile-moments-scopes [data-action-id="segment.feed"]',
            '[data-action-id="moments.more"]',
            '[data-action-id="moments.explore"]',
        ])
        self.gate._wait_ui_attribute.assert_called_once_with(
            self.receiver, '[data-acceptance-id="social-moments-page"]',
            "data-feed-scope", "explore", "Moments explore readback",
        )

    def test_scope_selection_preserves_an_already_selected_explore_feed(self) -> None:
        self.gate._wait_ui_attribute_value.return_value = "explore"
        open_mobile_moments_scope(self.gate, self.receiver, "explore")
        self.assertEqual([call.args[1] for call in self.gate._click_ui.call_args_list], [
            '.mobile-moments-scopes [data-action-id="segment.feed"]',
        ])
        self.gate._wait_ui_attribute.assert_called_once()
