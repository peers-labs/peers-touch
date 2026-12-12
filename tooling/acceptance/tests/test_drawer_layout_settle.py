"""Synthetic tests for the native drawer settle predicate.

These are domain-neutral frame-shape tests. They prove the wait keeps the
strong geometry/control contract while tolerating a lagging internal phase
flag under WKWebView automation.
"""
from __future__ import annotations

import unittest

from tooling.acceptance.gates.chat.drawer_layout import (
    DRAWER_STABLE_SAMPLES,
    drawer_geometry_valid,
    drawer_rect_signature,
    drawer_settle_ready,
    drawer_timeout_clauses,
)


def frame(*, phase: str = "idle", available: str = "true", width: float = 300.0,
          control_hit: bool = True, include_control: bool = True) -> dict:
    controls = []
    if include_control:
        controls = [{
            "id": "send", "hit": control_hit, "disabled": False,
            "box": {"left": 900.0, "right": 940.0, "top": 760.0, "bottom": 790.0},
        }]
    return {
        "stage": {"left": 0.0, "right": 1000.0, "top": 0.0, "bottom": 800.0},
        "catalog": {"left": 0.0, "right": width, "width": width},
        "handle": {"left": width - 6, "right": width},
        "phase": phase,
        "available": available,
        "controls": controls,
    }


class DrawerGeometryContractTests(unittest.TestCase):
    def test_valid_resting_frame(self) -> None:
        self.assertTrue(drawer_geometry_valid(frame()))

    def test_unavailable_handle_is_invalid(self) -> None:
        self.assertFalse(drawer_geometry_valid(frame(available="false")))

    def test_unhit_control_is_invalid(self) -> None:
        self.assertFalse(drawer_geometry_valid(frame(control_hit=False)))

    def test_malformed_snapshot_has_no_signature(self) -> None:
        self.assertIsNone(drawer_rect_signature(None))
        self.assertIsNone(drawer_rect_signature({}))


class DrawerSettleReadyTests(unittest.TestCase):
    def test_idle_phase_is_ready_immediately(self) -> None:
        value = frame(phase="idle")
        ready, sig, stable = drawer_settle_ready(value, None, 0)
        self.assertTrue(ready)
        self.assertIsNotNone(sig)
        self.assertEqual(stable, DRAWER_STABLE_SAMPLES)

    def test_settling_phase_needs_stable_signature(self) -> None:
        value = frame(phase="settling")
        sig = drawer_rect_signature(value)
        ready, _sig, stable = drawer_settle_ready(value, None, 0)
        self.assertFalse(ready)
        self.assertEqual(stable, 1)
        # Second identical sample reaches the stability threshold.
        ready, _sig, stable = drawer_settle_ready(value, sig, stable)
        self.assertTrue(ready)
        self.assertGreaterEqual(stable, DRAWER_STABLE_SAMPLES)

    def test_changing_geometry_resets_stability(self) -> None:
        first = frame(phase="settling", width=300.0)
        second = frame(phase="settling", width=296.0)
        sig_first = drawer_rect_signature(first)
        _ready, sig_out, stable = drawer_settle_ready(second, sig_first, 1)
        self.assertFalse(_ready)
        self.assertEqual(stable, 1)
        self.assertNotEqual(sig_out, sig_first)

    def test_invalid_geometry_never_ready_even_if_phase_idle(self) -> None:
        value = frame(phase="idle", control_hit=False)
        ready, _sig, stable = drawer_settle_ready(value, None, 5)
        self.assertFalse(ready)
        self.assertEqual(stable, 0)

    def test_timeout_clauses_flag_bad_control(self) -> None:
        value = frame(control_hit=False)
        clauses = drawer_timeout_clauses(value, width=676, height=672, geometry_seen=False)
        self.assertFalse(clauses["geometryEverValid"])
        self.assertEqual(clauses["phase"], "idle")
        self.assertEqual(len(clauses["controlsBad"]), 1)
        self.assertEqual(clauses["controlsBad"][0]["id"], "send")


if __name__ == "__main__":
    unittest.main()
