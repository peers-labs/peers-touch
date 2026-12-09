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

from tooling.acceptance.gates.chat import drawer_layout
from tooling.acceptance.gates.chat.drawer_layout import inherited_large_window_size


class CompactAuthSurfaceContractTest(unittest.TestCase):
    def test_compact_script_requires_exact_compact_geometry(self) -> None:
        script = drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT
        self.assertIn("innerWidth === 360", script)
        self.assertIn("innerHeight === 640", script)

    def test_compact_script_uses_stable_language_action_hook(self) -> None:
        script = drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT
        self.assertIn(
            "document.querySelector('[data-action-id=\"auth.language\"]')",
            script,
        )

    def test_compact_script_still_waits_for_veil_to_leave(self) -> None:
        self.assertIn(
            "document.querySelector('.pt-surface-veil:not(.is-leaving)')",
            drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT,
        )

    def test_compact_script_does_not_use_locale_literal_aria_selector(self) -> None:
        self.assertNotIn('button[aria-label="Language"]', drawer_layout.COMPACT_AUTH_SURFACE_SCRIPT)

    def test_prove_auth_surface_uses_shared_contract_script(self) -> None:
        import inspect

        source = inspect.getsource(drawer_layout.prove_auth_surface)
        self.assertIn("COMPACT_AUTH_SURFACE_SCRIPT", source)
        self.assertNotIn('button[aria-label="Language"]', source)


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


if __name__ == "__main__":
    unittest.main()
