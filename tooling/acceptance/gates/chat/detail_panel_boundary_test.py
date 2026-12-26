"""Ensure the visual oracle rejects the actual missing-divider regression."""

from __future__ import annotations

import copy
import unittest

from PIL import Image, ImageDraw

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.chat.detail_panel_boundary import (
    _leaf_is_closed,
    boundary_geometry_valid,
    boundary_pixels,
    wait_for_settled_leaf,
)


def sample(*, dark: bool = False, scale: int = 1, alpha: bool = False):
    background = [20, 20, 20, 255] if dark else [255, 255, 255, 255]
    border = ([255, 255, 255, 32] if dark else [0, 0, 0, 20]) if alpha else (
        [48, 48, 48, 255] if dark else [235, 235, 235, 255]
    )
    # Docked leaf at the right edge of a 320x220 logical viewport.
    rect = {"x": 160, "y": 10, "right": 320, "bottom": 210, "width": 160, "height": 200}
    observation = {
        "conversationId": "conversation-1", "leafKind": "detail",
        "docked": True, "visibleAttr": "true",
        "rect": rect,
        "stage": {"x": 0, "y": 10, "right": 320, "bottom": 210, "width": 320, "height": 200},
        "viewport": {"width": 320, "height": 220},
        "visible": True, "exposed": True, "borderWidth": 1, "borderStyle": "solid",
        "borderColor": border, "expectedColor": border, "backgroundColor": background,
    }
    image = Image.new("RGB", (320 * scale, 220 * scale), tuple(background[:3]))
    expected = tuple(round(border[i] * border[3] / 255 + background[i] * (1 - border[3] / 255))
                     for i in range(3))
    ImageDraw.Draw(image).rectangle(
        (160 * scale, 10 * scale, 161 * scale - 1, 210 * scale - 1), fill=expected,
    )
    return image, observation


class DetailsBoundaryOracleTest(unittest.TestCase):
    def test_light_dark_retina_and_translucent_theme_tokens(self):
        for dark in (False, True):
            for scale in (1, 2):
                for alpha in (False, True):
                    with self.subTest(dark=dark, scale=scale, alpha=alpha):
                        image, observation = sample(dark=dark, scale=scale, alpha=alpha)
                        self.assertTrue(boundary_pixels(image, observation)["passed"])

    def test_css_border_without_rendered_pixels_fails(self):
        image, observation = sample()
        ImageDraw.Draw(image).rectangle((160, 10, 160, 209), fill="white")
        self.assertFalse(boundary_pixels(image, observation)["passed"])

    def test_header_only_divider_fails(self):
        image, observation = sample()
        ImageDraw.Draw(image).rectangle((160, 74, 160, 209), fill="white")
        self.assertFalse(boundary_pixels(image, observation)["passed"])

    def test_line_partially_covered_below_header_fails(self):
        image, observation = sample(scale=2)
        ImageDraw.Draw(image).rectangle((320, 200, 321, 219), fill="white")
        self.assertFalse(boundary_pixels(image, observation)["passed"])

    def test_wrong_color_fails(self):
        image, observation = sample()
        ImageDraw.Draw(image).rectangle((160, 10, 160, 209), fill="black")
        self.assertFalse(boundary_pixels(image, observation)["passed"])

    def test_stage_inset_is_the_right_anchor_not_viewport_edge(self):
        # The chat layout root can carry a window/rail inset (here 4px); the
        # absolutely-positioned leaf anchors to that stage, not innerWidth.
        image, observation = sample()
        observation["viewport"] = {"width": 1280, "height": 800}
        observation["stage"] = {"x": 60, "y": 4, "right": 1276, "bottom": 796,
                                "width": 1216, "height": 792}
        observation["rect"] = {"x": 956, "y": 4, "right": 1276, "bottom": 796,
                               "width": 320, "height": 792}
        self.assertTrue(boundary_geometry_valid(observation))

        # A leaf pinned to the raw viewport edge while the stage is inset is wrong.
        wrong = copy.deepcopy(observation)
        wrong["rect"] = {**wrong["rect"], "right": 1280, "x": 960}
        self.assertFalse(boundary_geometry_valid(wrong))

    def test_wrong_owner_hidden_and_overflowing_geometry_fail(self):
        image, original = sample()
        mutations = [
            {"borderWidth": 0}, {"borderStyle": "none"},
            {"visible": False}, {"exposed": False}, {"docked": False},
            {"borderColor": [0, 0, 0, 0]},
            {"borderColor": [252, 252, 252, 255], "expectedColor": [252, 252, 252, 255]},
            {"expectedColor": [0, 0, 0, 255]},
            {"conversationId": None},
            {"rect": {**original["rect"], "right": 340}},
            {"rect": {**original["rect"], "bottom": 230}},
            {"rect": {**original["rect"], "height": 0}},
            {"stage": {**original["stage"], "bottom": 200}},
            {"borderColor": None}, {"rect": None},
        ]
        for mutation in mutations:
            with self.subTest(mutation=mutation):
                observation = {**copy.deepcopy(original), **mutation}
                self.assertFalse(boundary_geometry_valid(observation))
                with self.assertRaises(GateError):
                    boundary_pixels(image, observation)


class _FakeLeafClient:
    def __init__(self, observations):
        self._observations = list(observations)
        self.calls = 0

    def execute_script(self, _script, _selector=None):
        self.calls += 1
        if self._observations:
            return self._observations.pop(0)
        return self._last

    def set_last(self, value):
        self._last = value


class DetailsLeafSettleWaitTest(unittest.TestCase):
    def _settled(self):
        _, observation = sample()
        return observation

    def test_waits_through_slide_in_until_two_identical_ready_samples(self):
        settled = self._settled()
        animating = {
            **copy.deepcopy(settled), "docked": False, "visible": False,
            "rect": {**settled["rect"], "x": 480, "right": 640},
        }
        client = _FakeLeafClient([animating, settled, copy.deepcopy(settled)])
        result = wait_for_settled_leaf(client, interval=0, timeout=2)
        self.assertEqual(result["rect"]["x"], settled["rect"]["x"])
        self.assertGreaterEqual(client.calls, 3)

    def test_changing_ready_geometry_resets_stability(self):
        first = self._settled()
        moved = {**copy.deepcopy(first), "rect": {**first["rect"], "x": 159, "right": 319}}
        stable = copy.deepcopy(first)
        client = _FakeLeafClient([first, moved, stable, stable])
        result = wait_for_settled_leaf(client, interval=0, timeout=2)
        self.assertEqual(result["rect"]["x"], stable["rect"]["x"])

    def test_times_out_when_leaf_never_settles(self):
        hidden = {**self._settled(), "docked": False, "visible": False}
        client = _FakeLeafClient([hidden])
        client.set_last(hidden)
        with self.assertRaises(GateError):
            wait_for_settled_leaf(client, interval=0.001, timeout=0.02)

    def test_close_uses_root_progress_not_docked_flag(self):
        open_obs = {**self._settled(), "docked": True, "rootProgress": "1"}
        closing = {**self._settled(), "docked": True, "rootProgress": "0.4"}
        closed = {**self._settled(), "docked": True, "visible": False, "rootProgress": "0"}
        self.assertFalse(_leaf_is_closed(open_obs))
        self.assertFalse(_leaf_is_closed(closing))
        self.assertTrue(_leaf_is_closed(closed))
        self.assertTrue(_leaf_is_closed(None))


if __name__ == "__main__":
    unittest.main()
