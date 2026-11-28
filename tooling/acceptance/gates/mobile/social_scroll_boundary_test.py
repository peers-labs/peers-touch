import unittest
from unittest.mock import Mock

from tooling.acceptance.core.errors import GateError
from tooling.acceptance.gates.mobile.social_scroll_boundary import (
    MEASURE, observe_long_comments, require_boundary,
)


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
