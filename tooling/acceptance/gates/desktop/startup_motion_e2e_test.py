"""Regression checks for the measured native-center oracle."""

import unittest

from tooling.acceptance.gates.desktop.startup_motion_e2e import center_error


def frame(x, y, width, height):
    return {"bounds": {"X": x, "Y": y, "Width": width, "Height": height}}


class CenterOracleTest(unittest.TestCase):
    def test_expansion_around_one_center_is_stationary(self):
        self.assertEqual(center_error([
            frame(600, 400, 360, 640),
            frame(300, 360, 960, 720),
            frame(180, 320, 1200, 800),
        ]), 0)

    def test_half_point_quantization_is_measured_without_accumulation(self):
        self.assertEqual(center_error([
            frame(600, 400, 360, 640),
            frame(300.5, 360.5, 960, 720),
            frame(180, 320, 1200, 800),
        ]), 0.5)

    def test_retargets_cannot_hide_accumulated_center_drift(self):
        self.assertEqual(center_error([
            frame(600, 400, 360, 640),
            frame(300.5, 360.5, 960, 720),
            frame(181, 321, 1200, 800),
        ]), 1)


if __name__ == "__main__":
    unittest.main()
