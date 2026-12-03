"""Regression checks for the measured native-center oracle."""

import unittest

from tooling.acceptance.gates.desktop.startup_motion_e2e import center_error, restore_observation_errors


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

    def test_restore_oracle_rejects_auth_flash_and_missing_early_observation(self):
        row = dict(sameNode=True, sameRing=True, sameLogo=True, wordmark=False,
                   logoLoaded=True, logoSize=[96, 96], logoCenter=[550, 380],
                   width=1100, height=760, opacity=1, ready=False, readyFrames=0,
                   authVisible=False)
        released = {**row, "opacity": 0, "ready": True, "readyFrames": 2}
        self.assertEqual(restore_observation_errors([row, released]), [])
        self.assertIn("valid session painted an account gate",
                      restore_observation_errors([row, {**released, "authVisible": True}]))
        self.assertIn("missing pre-ready document observation",
                      restore_observation_errors([released]))
        self.assertIn("loading released before ready paint",
                      restore_observation_errors([row, {**released, "readyFrames": 1}]))
        self.assertIn("loading node, ring or original Logo replaced",
                      restore_observation_errors([row, {**released, "sameLogo": False}]))


if __name__ == "__main__":
    unittest.main()
