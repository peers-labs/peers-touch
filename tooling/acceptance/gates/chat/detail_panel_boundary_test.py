"""Ensure the visual oracle rejects the actual missing-divider regression."""

from __future__ import annotations

import copy
import unittest

from PIL import Image, ImageDraw

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.chat.detail_panel_boundary import (
    boundary_geometry_valid,
    boundary_pixels,
)


def sample(*, dark: bool = False, scale: int = 1, alpha: bool = False):
    background = [20, 20, 20, 255] if dark else [255, 255, 255, 255]
    border = ([255, 255, 255, 32] if dark else [0, 0, 0, 20]) if alpha else (
        [48, 48, 48, 255] if dark else [235, 235, 235, 255]
    )
    observation = {
        "conversationId": "conversation-1", "paneConversationId": "conversation-1",
        "rect": {"x": 160, "y": 10, "right": 320, "bottom": 210, "width": 160, "height": 200},
        "pane": {"x": 0, "y": 10, "right": 160, "bottom": 210},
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

    def test_wrong_owner_hidden_transparent_and_overlapping_geometry_fail(self):
        image, original = sample()
        mutations = [
            {"borderWidth": 0}, {"borderStyle": "none"},
            {"visible": False}, {"exposed": False},
            {"borderColor": [0, 0, 0, 0]},
            {"borderColor": [252, 252, 252, 255], "expectedColor": [252, 252, 252, 255]},
            {"expectedColor": [0, 0, 0, 255]},
            {"paneConversationId": "another-conversation"},
            {"pane": {**original["pane"], "right": 180}},
            {"rect": {**original["rect"], "bottom": 230}},
            {"rect": {**original["rect"], "height": 0}},
            {"borderColor": None}, {"rect": None},
        ]
        for mutation in mutations:
            with self.subTest(mutation=mutation):
                observation = {**copy.deepcopy(original), **mutation}
                self.assertFalse(boundary_geometry_valid(observation))
                with self.assertRaises(GateError):
                    boundary_pixels(image, observation)


if __name__ == "__main__":
    unittest.main()
