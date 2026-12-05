from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image, ImageDraw

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.station_access.desktop_loading_motion import (
    DesktopLoadingMotionCapture, assert_loading_motion, measure_loading_frame,
)


def frame(size=(800, 720), offset=(0, 0), theme="light", phase=0):
    image = Image.new("RGB", size, (244, 245, 244) if theme == "light" else (17, 19, 21))
    x, y = size[0] // 2 + offset[0], size[1] // 2 + offset[1]
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((x - 38, y - 38, x + 37, y + 37), radius=14, fill="white")
    draw.text((x - 14, y - 6), "Peers", fill=(5, 10, 20))
    ring = (x - 10, y + 64, x + 10, y + 84)
    draw.ellipse(ring, outline=(190, 195, 190), width=2)
    draw.arc(ring, phase, phase + 90, fill=(47, 106, 80), width=2)
    return image


class DesktopLoadingPixelTests(unittest.TestCase):
    def test_original_tile_is_measured_in_both_themes(self):
        for theme in ("light", "dark"):
            measured = measure_loading_frame(frame(theme=theme))
            self.assertLessEqual(max(abs(value) for value in measured["centerOffset"]), 1)
            self.assertEqual(measured["backgroundSpread"], 0)

    def test_pre_fix_drift_fails_even_with_a_complete_logo(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            rows = []
            for index in range(3):
                filename = f"{index}.png"
                frame(offset=(-89, -24)).save(output / filename)
                rows.append({"file": filename, "timeMs": index})
            with self.assertRaisesRegex(GateError, "Logo drifted"):
                assert_loading_motion(rows, output)

    def test_native_white_band_fails(self):
        image = frame()
        ImageDraw.Draw(image).rectangle((700, 0, 799, 719), fill="white")
        with TemporaryDirectory() as directory:
            output = Path(directory)
            image.save(output / "band.png")
            with self.assertRaisesRegex(GateError, "different background"):
                assert_loading_motion([{"file": "band.png", "timeMs": n} for n in range(3)], output)

    def test_blank_or_undersampled_motion_cannot_pass(self):
        with self.assertRaisesRegex(GateError, "original loading icon"):
            measure_loading_frame(Image.new("RGB", (800, 720), (244, 245, 244)))
        with self.assertRaisesRegex(GateError, "at least three"):
            assert_loading_motion([], Path("."))

    def test_stretched_tile_cannot_pass(self):
        image = Image.new("RGB", (800, 720), (244, 245, 244))
        ImageDraw.Draw(image).rounded_rectangle((340, 322, 460, 398), radius=14, fill="white")
        with self.assertRaisesRegex(GateError, "original loading icon"):
            measure_loading_frame(image)

    def test_immediate_reduced_motion_is_not_claimed_as_pixel_proof(self):
        with TemporaryDirectory() as directory:
            capture = DesktopLoadingMotionCapture(42, Path(directory), reduced_motion=True)
            capture.frames = [{"size": [800, 720]}]
            self.assertEqual(capture.verify()["status"], "NOT_APPLICABLE")
            capture.reduced_motion = False
            with self.assertRaisesRegex(GateError, "at least three"):
                capture.verify()

    def test_missing_reduced_motion_capture_cannot_pass(self):
        with TemporaryDirectory() as directory:
            capture = DesktopLoadingMotionCapture(42, Path(directory), reduced_motion=True)
            with self.assertRaisesRegex(GateError, "did not change"):
                capture.verify()

    def test_final_size_loading_drift_cannot_be_skipped(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            capture = DesktopLoadingMotionCapture(42, output)
            capture.opaque_until_ms = 5
            for index, size in enumerate(((500, 690), (600, 700), (700, 710), (800, 720), (800, 720))):
                filename = f"{index}.png"
                frame(size=size, offset=(-12, 0) if index == 4 else (0, 0)).save(output / filename)
                capture.frames.append({"file": filename, "timeMs": index, "size": list(size)})
            with self.assertRaisesRegex(GateError, "Logo drifted"):
                capture.verify()

    def test_fade_is_excluded_by_surface_release_not_window_size(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            capture = DesktopLoadingMotionCapture(42, output)
            capture.opaque_until_ms = 4
            for index, size in enumerate(((500, 690), (600, 700), (700, 710), (800, 720), (800, 720))):
                filename = f"{index}.png"
                image = frame(size=size, phase=index * 60) if index < 4 else Image.new("RGB", size, "black")
                image.save(output / filename)
                capture.frames.append({"file": filename, "timeMs": index, "size": list(size)})
            proof = capture.verify()
            self.assertEqual(proof["pixelFrames"], 4)
            self.assertEqual(proof["finalSizeLoadingFrames"], 1)

    def test_frozen_ring_cannot_pass_centered_logo_pixels(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            rows = []
            for index in range(3):
                filename = f"{index}.png"
                frame(size=(600 + 100 * index, 700 + 10 * index)).save(output / filename)
                rows.append({"file": filename, "timeMs": index})
            with self.assertRaisesRegex(GateError, "ring did not animate"):
                assert_loading_motion(rows, output)

    def test_rotating_original_ring_passes_in_both_themes(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            for theme in ("light", "dark"):
                rows = []
                for index in range(3):
                    filename = f"{index}.png"
                    frame(size=(600 + 100 * index, 700 + 10 * index), phase=index * 60, theme=theme).save(output / filename)
                    rows.append({"file": filename, "timeMs": index})
                self.assertGreaterEqual(assert_loading_motion(rows, output)["ringChangedPixels"], 12)
