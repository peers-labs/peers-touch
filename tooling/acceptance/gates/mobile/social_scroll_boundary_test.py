import ast
import inspect
import unittest
from unittest.mock import Mock

from tooling.acceptance.core.errors import GateError
from tooling.acceptance.gates.mobile.social_scroll_boundary import (
    MEASURE, observe_long_comments, require_boundary, require_reaction_boundary,
)
from tooling.acceptance.gates.mobile.simulator_social_e2e import SimulatorSocialGate


class SocialCommentSeedTest(unittest.TestCase):
    def seed_loop(self):
        source = ast.parse(inspect.getsource(inspect.getmodule(SimulatorSocialGate)))
        owner = next(node for node in source.body if isinstance(node, ast.ClassDef)
                     and node.name == "SimulatorSocialGate")
        method = next(node for node in owner.body if isinstance(node, ast.FunctionDef)
                      and node.name == "_run_ios_thread_reaction")
        loop = next(node for node in method.body if isinstance(node, ast.For))
        return compile(ast.fix_missing_locations(ast.Module(
            body=[loop], type_ignores=[],
        )), "<original-social-comment-seed>", "exec")

    def test_retained_recipient_pools_are_maintained_without_retrying_comments(self):
        pools = {"alice": 54, "bob": 27}
        counts = {"alice": 0, "bob": 0}
        comments = []

        def action(actor, name, payload=None):
            if name == "moments.private.reconcile":
                if pools[actor] <= 20:
                    pools[actor] = 100
                return
            self.assertEqual(name, "moments.comment")
            self.assertEqual(payload["postId"], "post")
            if not all(pools.values()):
                raise RuntimeError("SOCIAL_PRIVATE_RECIPIENT_KEY_UNAVAILABLE")
            for recipient in pools:
                pools[recipient] -= 1
            counts[actor] += 1
            if counts[actor] > 30:
                raise RuntimeError("SOCIAL_PRIVATE_RATE_LIMITED")
            comments.append(payload["content"])

        session = Mock()
        session.call_action.side_effect = lambda *args: action("bob", *args)
        peer = Mock()
        peer.call_action.side_effect = lambda *args: action("alice", *args)
        exec(self.seed_loop(), {
            "session": session, "peer_session": peer, "post_id": "post",
        })
        self.assertEqual(counts, {"alice": 20, "bob": 20})
        self.assertEqual(len(comments), 40)
        self.assertEqual(len(set(comments)), 40)
        self.assertTrue(all(value > 0 for value in pools.values()))

    def test_failed_pool_maintenance_stops_before_any_comment(self):
        session = Mock()
        session.call_action.side_effect = RuntimeError("pool publication failed")
        peer = Mock()
        with self.assertRaisesRegex(RuntimeError, "pool publication failed"):
            exec(self.seed_loop(), {
                "session": session, "peer_session": peer, "post_id": "post",
            })
        session.call_action.assert_called_once_with("moments.private.reconcile")
        peer.call_action.assert_not_called()


class SocialScrollBoundaryTest(unittest.TestCase):
    def geometry(self, scroll_top: float = 0) -> dict:
        return {
            "header": {"top": 59, "bottom": 111, "left": 0, "width": 402, "height": 52},
            "scroll": {"top": 111, "bottom": 791, "left": 0, "width": 402, "height": 680},
            "tabbar": {"top": 791, "bottom": 874, "left": 0, "width": 402, "height": 83},
            "safeTop": 59, "scrollTop": scroll_top, "pageScrollTop": 0,
            "scrollHeight": 2300, "clientHeight": 680, "commentsVisible": 41,
            "escapedContent": [],
        }

    def test_fixed_rails_with_native_long_scroll_are_accepted(self) -> None:
        require_boundary(self.geometry(), self.geometry(900))

    def test_reaction_picker_inside_reading_region_is_accepted(self) -> None:
        require_reaction_boundary(
            {"left": 180, "right": 398, "top": 115, "bottom": 333}, self.geometry(),
        )

    def test_reaction_picker_cannot_cover_status_toolbar_or_bottom_navigation(self) -> None:
        for top, bottom in ((4, 222), (80, 298), (600, 818)):
            with self.subTest(top=top, bottom=bottom):
                with self.assertRaisesRegex(GateError, "escapes its reading viewport"):
                    require_reaction_boundary(
                        {"left": 180, "right": 398, "top": top, "bottom": bottom},
                        self.geometry(),
                    )

    def test_reaction_picker_rejects_horizontal_escape_and_empty_geometry(self) -> None:
        for left, right, top, bottom in (
            (-4, 214, 115, 333), (200, 418, 115, 333),
            (180, 180, 115, 333), (180, 398, 115, 115),
        ):
            with self.subTest(left=left, right=right, top=top, bottom=bottom):
                with self.assertRaises(GateError):
                    require_reaction_boundary(
                        {"left": left, "right": right, "top": top, "bottom": bottom},
                        self.geometry(),
                    )

    def test_reaction_picker_missing_or_nonfinite_measurement_cannot_pass(self) -> None:
        for panel in (None, {}, {"left": 0, "right": 200, "top": float("nan"), "bottom": 333}):
            with self.subTest(panel=panel):
                with self.assertRaisesRegex(GateError, "rectangle is invalid"):
                    require_reaction_boundary(panel, self.geometry())

    def test_old_page_scroll_and_content_in_safe_area_are_rejected(self) -> None:
        after = self.geometry(900)
        after["pageScrollTop"] = 900
        after["scroll"]["top"] = 0
        after["escapedContent"] = [{"x": 201, "y": 29}]
        with self.assertRaises(GateError):
            require_boundary(self.geometry(), after)

    def test_each_rail_movement_and_each_clipping_failure_are_rejected(self) -> None:
        for region, edge, value in (
            ("header", "bottom", 113), ("tabbar", "top", 789),
            ("scroll", "top", 59), ("scroll", "bottom", 820),
        ):
            with self.subTest(region=region, edge=edge):
                after = self.geometry(900)
                after[region][edge] = value
                with self.assertRaises(GateError):
                    require_boundary(self.geometry(), after)

    def test_missing_long_list_or_touch_scroll_cannot_pass(self) -> None:
        for key, value in (
            ("commentsVisible", 10), ("scrollHeight", 700), ("scrollTop", 0),
        ):
            with self.subTest(key=key):
                before, after = self.geometry(), self.geometry(900)
                if key == "scrollTop":
                    after[key] = value
                else:
                    before[key] = value
                with self.assertRaises(GateError):
                    require_boundary(before, after)

    def test_native_drags_and_captures_use_the_original_session(self) -> None:
        before, after = self.geometry(), self.geometry(900)
        session = Mock()
        reads = iter((before, after))
        session.execute_script.side_effect = (
            lambda script, *args: next(reads) if script == MEASURE else None
        )
        capture = Mock(side_effect=lambda stage: {
            "screenshot": {"path": f"{stage}/screenshot.png"},
        })
        result = observe_long_comments(session, capture=capture)
        session.switch_to_native.assert_called_once()
        session.switch_to_app_webview.assert_called()
        gestures = [
            call for call in session.execute_script.call_args_list
            if call.args[0] != MEASURE
        ]
        self.assertEqual(len(gestures), 3)
        self.assertTrue(all(call.args[0] == "mobile: dragFromToForDuration" for call in gestures))
        self.assertEqual(capture.call_args_list[0].args, ("top",))
        self.assertEqual(capture.call_args_list[1].args, ("scrolled",))
        self.assertEqual(result["after"]["scrollTop"], 900)

    def test_failed_drag_restores_the_application_context(self) -> None:
        session = Mock()
        session.execute_script.side_effect = (
            lambda script, *args: self.geometry() if script == MEASURE
            else (_ for _ in ()).throw(RuntimeError("native drag failed"))
        )
        with self.assertRaisesRegex(RuntimeError, "native drag failed"):
            observe_long_comments(session, capture=Mock(return_value={}))
        session.switch_to_app_webview.assert_called_once()


if __name__ == "__main__":
    unittest.main()
