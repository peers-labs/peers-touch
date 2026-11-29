"""Source tests for the authored and receiver-visible readback oracle."""

import unittest
from unittest.mock import Mock

from tooling.acceptance.core import DriverError, GateError
from tooling.acceptance.gates.mobile.simulator_e2e import SimulatorAppiumSession
from tooling.acceptance.gates.mobile.moments_cutover import (
    assert_public_composer_signed,
    open_mobile_moments_scope,
    read_mobile_moments_feed,
)


class MomentsCutoverTests(unittest.TestCase):
    def setUp(self) -> None:
        self.gate = Mock()
        self.gate._wait_for_value.side_effect = lambda reader, _label: reader()
        self.sender = Mock()
        self.receiver = Mock()
        self.post = {
            "postId": "42", "authorPtid": "ptid:alice", "text": "run-public",
            "deleted": False, "audienceKind": 1,
            "publicFeedRef": "oss://station-a/post/42",
        }
        self.receiver.call_action.return_value = {"posts": [self.post]}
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

    def test_illegal_id_or_deleted_post_cannot_supply_publication_proof(self) -> None:
        for post_id in ("0", "01", "-1", "1.0", "１", str(1 << 63), "9" * 200, None, 42):
            with self.subTest(post_id=post_id), self.assertRaisesRegex(GateError, "canonical"):
                self.run_cutover([{**self.post, "postId": post_id}])
        for update in ({"deleted": True}, {"deleted": None}, {"audienceKind": 2}):
            with self.subTest(update=update), self.assertRaisesRegex(GateError, "live public"):
                self.run_cutover([{**self.post, **update}])
        self.gate._wait_post_visible.assert_not_called()
        self.capture.assert_not_called()

    def test_invalid_signed_object_reference_cannot_supply_publication_proof(self) -> None:
        for ref in ("", "oss://station-a/post/0", "oss://station-a/post/01",
                    f"oss://station-a/post/{1 << 63}", "oss://station-a/post/42\n",
                    "https://station-a/post/42", None):
            with self.subTest(ref=ref), self.assertRaisesRegex(GateError, "canonical"):
                self.run_cutover([{**self.post, "publicFeedRef": ref}])
        self.capture.assert_not_called()

    def test_receiver_requires_same_complete_reference_and_live_public_content(self) -> None:
        for posts in (
            [], [self.post, self.post],
            [{**self.post, "publicFeedRef": "oss://station-b/post/42"}],
            [{**self.post, "authorPtid": "ptid:bob"}],
            [{**self.post, "deleted": True}],
            [{**self.post, "audienceKind": 2}],
        ):
            with self.subTest(posts=posts), self.assertRaises(GateError):
                self.receiver.call_action.return_value = {"posts": posts}
                self.run_cutover([self.post])
        self.gate._wait_post_visible.assert_not_called()
        self.capture.assert_not_called()

    def test_receiver_failure_keeps_the_oracle_failed(self) -> None:
        self.gate._wait_post_visible.side_effect = GateError("not received")
        with self.assertRaisesRegex(GateError, "not received"):
            self.run_cutover([self.post])
        self.capture.assert_not_called()

    def test_native_receiver_uses_its_original_capture_owner(self) -> None:
        self.receiver = Mock(spec=SimulatorAppiumSession)
        self.receiver.call_action.return_value = {"posts": [self.post]}
        result = self.run_cutover([self.post])
        self.capture.assert_called_once_with()
        self.assertEqual(result["publicReceiverScreenshot"], {"path": "native-receiver.png"})

    def test_receiver_capture_failure_does_not_publish_success(self) -> None:
        self.capture.side_effect = GateError("native screenshot unavailable")
        with self.assertRaisesRegex(GateError, "native screenshot unavailable"):
            self.run_cutover([self.post])

    def test_superseded_refresh_waits_for_verified_author_readback(self) -> None:
        reads = iter([
            DriverError(
                'acceptance.mobile.momentsFeedUnavailable:'
                '{"loadState":"idle","failure":null,"errorMessage":""}'
            ),
            {"posts": [self.post]},
        ])

        def read(name: str, *_: object) -> dict | None:
            if name != "moments.feed.read":
                return None
            value = next(reads)
            if isinstance(value, Exception):
                raise value
            return value

        def wait(reader: object, _label: str) -> object:
            for _ in range(3):
                result = reader()
                if result is not None:
                    return result
            raise GateError("verified feed did not converge")

        self.sender.call_action.side_effect = read
        self.gate._wait_for_value.side_effect = wait
        result = assert_public_composer_signed(
            self.gate, self.sender, self.receiver, "ptid:alice", "run-public",
            capture_receiver=self.capture,
        )
        self.assertEqual(result["publicPostId"], "42")
        self.gate._wait_post_visible.assert_called_once_with(self.receiver, "42", "run-public")
        self.capture.assert_called_once_with()

    def test_feed_reader_only_defers_the_exact_superseded_state(self) -> None:
        error = DriverError(
            'Mobile Acceptance action transport failed: '
            'acceptance.mobile.momentsFeedUnavailable:'
            '{"loadState":"idle","failure":null,"errorMessage":""}'
        )
        self.sender.call_action.side_effect = error
        self.assertIsNone(read_mobile_moments_feed(self.sender))

    def test_feed_reader_keeps_real_or_malformed_failures(self) -> None:
        failures = [
            '{"loadState":"error","failure":{"kind":"refresh"},"errorMessage":"offline"}',
            '{"loadState":"idle","failure":null,"errorMessage":"signature rejected"}',
            '{"loadState":"refreshing","failure":null,"errorMessage":""}',
            '{"loadState":"idle","failure":null}',
            'not-json',
        ]
        for detail in failures:
            with self.subTest(detail=detail):
                error = DriverError(f"acceptance.mobile.momentsFeedUnavailable:{detail}")
                self.sender.call_action.side_effect = error
                with self.assertRaises(DriverError) as raised:
                    read_mobile_moments_feed(self.sender)
                self.assertIs(raised.exception, error)
        error = DriverError("acceptance.mobile.activeMomentsRuntimeRequired")
        self.sender.call_action.side_effect = error
        with self.assertRaises(DriverError) as raised:
            read_mobile_moments_feed(self.sender)
        self.assertIs(raised.exception, error)

    def test_feed_reader_rejects_non_object_readback(self) -> None:
        self.sender.call_action.return_value = []
        with self.assertRaisesRegex(GateError, "did not return an object"):
            read_mobile_moments_feed(self.sender)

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
