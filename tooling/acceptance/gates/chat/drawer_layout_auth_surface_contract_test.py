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


if __name__ == "__main__":
    unittest.main()
