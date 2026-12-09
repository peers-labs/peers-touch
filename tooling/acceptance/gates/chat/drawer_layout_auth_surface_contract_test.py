"""Regression contract for the compact cold-launch auth-surface probe.

The Desktop auth footer language control is the product-owned
``[data-action-id="auth.language"]`` button whose accessible name is a
localized switch-action label. The previous probe matched the literal English
``button[aria-label="Language"]`` (the superseded Settings LanguageSwitcher),
so the canonical same-station two-client Gate timed out at
``compact native login on cold launch`` on the current auth surface.

These tests pin the observation contract to the stable action hook while
preserving the original assertion intent: exact 360x640 compact viewport and
no active surface veil. The end-to-end Gate rerun is the functional proof.
"""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.gates.chat import drawer_layout
from tooling.acceptance.gates.chat.drawer_layout import inherited_large_window_size
from tooling.acceptance.core.errors import GateError


class CompactAuthSurfaceContractTest(unittest.TestCase):
    def test_compact_script_requires_exact_compact_geometry(self) -> None:
        script = drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT
        self.assertIn("innerWidth === 360", script)
        self.assertIn("innerHeight === 640", script)

    def test_compact_script_uses_stable_language_action_hook(self) -> None:
        script = drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT
        self.assertIn(
            "uniqueDOMTarget('[data-action-id=\"auth.language\"]', {action: 'observe'})",
            script,
        )

    def test_compact_script_waits_for_original_loading_node_release(self) -> None:
        self.assertIn(
            "veil.hasAttribute('data-hidden')",
            drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT,
        )
        self.assertNotIn("pt-surface-veil:not", drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT)

    def test_compact_script_does_not_use_locale_literal_aria_selector(self) -> None:
        self.assertNotIn('button[aria-label="Language"]', drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT)

    def test_prove_auth_surface_uses_shared_contract_script(self) -> None:
        import inspect

        source = inspect.getsource(drawer_layout.prove_auth_surface)
        self.assertIn("COMPACT_AUTH_SURFACE_SCRIPT", source)
        self.assertNotIn('button[aria-label="Language"]', source)

    def test_failed_auth_retains_original_frame_without_replacing_failure(self) -> None:
        frame = {"width": 1200, "height": 800, "veilReleased": False, "paintedFrames": 0}
        for screenshot_fails in (False, True):
            with self.subTest(screenshot_fails=screenshot_fails):
                gate = Mock(report=SimpleNamespace(runtime={}))
                if screenshot_fails:
                    gate.save_screenshot.side_effect = RuntimeError("capture unavailable")
                client = Mock()
                client.execute_script.side_effect = lambda script: (
                    frame if script == drawer_layout.AUTH_SURFACE_OBSERVATION_SCRIPT else False
                )

                def fail_original_wait(predicate, description, **kwargs):
                    self.assertFalse(predicate())
                    raise GateError("original cold launch timeout")

                with patch.object(drawer_layout, "wait_until", side_effect=fail_original_wait):
                    with self.assertRaisesRegex(GateError, "original cold launch timeout"):
                        drawer_layout.prove_auth_surface(gate, client, "alice")
                saved = gate.report.runtime["authSurfaces"]["alice"]
                self.assertEqual(saved["coldObservation"], frame)
                self.assertEqual(saved["failureObservation"], frame)
                client.driver.refresh.assert_not_called()


class InheritedLargeWindowSizeTest(unittest.TestCase):
    def test_retina_compact_window_does_not_double_scale_by_dpr(self) -> None:
        # Observed on a Retina host (devicePixelRatio=2): compact rect and CSS
        # viewport are both 360x640 in the WDIO driver's logical space. The
        # old dpr-multiplied formula requested 2040x960 and never reached 1200.
        width, height = inherited_large_window_size(360, 640, 360, 640)
        self.assertEqual((width, height), (1200, 800))

    def test_decorated_outer_rect_compensates_outer_inner_delta(self) -> None:
        # If the driver reports an outer rect larger than the CSS viewport due
        # to window decoration, preserve that delta when enlarging.
        width, height = inherited_large_window_size(368, 672, 360, 640)
        self.assertEqual((width, height), (1208, 832))

    def test_non_retina_matches_linear_growth(self) -> None:
        width, height = inherited_large_window_size(360, 640, 360, 640)
        self.assertEqual(width - 360, 1200 - 360)
        self.assertEqual(height - 640, 800 - 640)

    def test_prove_auth_surface_no_longer_multiplies_by_device_pixel_ratio(self) -> None:
        import inspect

        source = inspect.getsource(drawer_layout.prove_auth_surface)
        self.assertIn("inherited_large_window_size", source)
        self.assertNotIn('scale: devicePixelRatio', source)
        self.assertNotIn('* scale', source)

    def test_profile_and_drawer_targets_keep_logical_viewport_sizes(self) -> None:
        # The authenticated Retina window also reports rect and CSS sizes in
        # logical units. Cover both widening and the compressed drawer frames.
        targets = (
            (1360, 800), (1280, 800), (1200, 800), (1100, 800),
            (900, 800), (676, 800), (676, 672), (554, 672),
            (390, 320), (554, 320), (676, 420), (1200, 672),
        )
        for width, height in targets:
            with self.subTest(width=width, height=height):
                self.assertEqual(
                    inherited_large_window_size(
                        1200, 800, 1200, 800, width, height,
                    ),
                    (width, height),
                )

    def test_compressed_layout_keeps_outer_window_decoration(self) -> None:
        self.assertEqual(
            inherited_large_window_size(1208, 832, 1200, 800, 390, 320),
            (398, 352),
        )

    def test_all_layout_probes_use_the_same_logical_resize_contract(self) -> None:
        import inspect

        for probe in (drawer_layout.prove_profile_layout, drawer_layout.prove_drawer_layout):
            with self.subTest(probe=probe.__name__):
                source = inspect.getsource(probe)
                self.assertIn("inherited_large_window_size", source)
                self.assertNotIn("devicePixelRatio", source)
                self.assertNotIn("* scale", source)


class ProfileFramePublicationTest(unittest.TestCase):
    def test_open_leaf_does_not_qualify_previous_resize_allocation(self) -> None:
        # Native R6: innerWidth was already 1280 and the stage had shrunk,
        # while the shared allocation still described the preceding 1360 frame.
        stale = {"progress": 1, "stage": {"width": 1276}, "allocatedWidth": 1356}
        current = {**stale, "allocatedWidth": 1276}
        self.assertFalse(drawer_layout.profile_geometry_current(stale))
        self.assertTrue(drawer_layout.profile_geometry_current(current))

    def test_frame_wait_consumes_later_publication(self) -> None:
        from unittest.mock import Mock, patch

        stale = {"progress": 1, "stage": {"width": 1276}, "allocatedWidth": 1356}
        current = {**stale, "allocatedWidth": 1276}
        observe = Mock(side_effect=(stale, stale, current))
        with patch("tooling.acceptance.gates.chat.native_support.time.sleep"):
            result = drawer_layout.wait_until(
                lambda: value if drawer_layout.profile_geometry_current(value := observe()) else None,
                "profile allocation publication", timeout=1, interval=.05,
            )
        self.assertIs(result, current)
        self.assertEqual(observe.call_count, 3)

    def test_current_allocation_does_not_hide_unreachable_controls(self) -> None:
        value = {
            "progress": 1, "stage": {"width": 1276}, "allocatedWidth": 1276,
            "closeHit": False, "editorHit": False,
        }
        # Once the owner publishes, keep the failed hit state for the Gate's
        # original assertions instead of silently polling until it disappears.
        self.assertTrue(drawer_layout.profile_geometry_current(value))
        self.assertFalse(value["closeHit"])

    def test_leaf_travel_is_still_pending_on_current_frame(self) -> None:
        self.assertFalse(drawer_layout.profile_geometry_current({
            "progress": .8, "stage": {"width": 1276}, "allocatedWidth": 1276,
        }))

    def test_missing_nonfinite_or_empty_allocation_cannot_qualify(self) -> None:
        for value in (
            None, {}, {"progress": 1},
            {"progress": 1, "stage": {"width": 1276}},
            {"progress": 1, "stage": {"width": 1276}, "allocatedWidth": float("nan")},
            {"progress": 1, "stage": {"width": float("inf")}, "allocatedWidth": 1276},
            {"progress": 1, "stage": {"width": 0}, "allocatedWidth": 0},
            {"progress": 1, "stage": {"width": True}, "allocatedWidth": True},
        ):
            with self.subTest(value=value):
                self.assertFalse(drawer_layout.profile_geometry_current(value))


if __name__ == "__main__":
    unittest.main()
