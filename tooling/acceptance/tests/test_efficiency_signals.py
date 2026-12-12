"""Tests for the acceptance self-evolution efficiency signal sensor."""

from __future__ import annotations

import unittest

from tooling.acceptance.core.efficiency_signals import (
    SIGNAL_SCHEMA,
    build_signal_report,
    rank_timings,
    signals_from_benchmark,
)


class EfficiencySignalTests(unittest.TestCase):
    def test_rank_timings_descending_with_guard_metadata(self) -> None:
        signals = rank_timings(
            {"macos_sdk_installation": 11.0, "rust_installation": 0.9, "tiny": 0.2},
            evidence="profile.json",
            min_seconds=1.0,
        )
        self.assertEqual([s.segment for s in signals], ["macos_sdk_installation"])
        top = signals[0]
        self.assertEqual(top.risk, "guarded")
        self.assertIn("drift", top.action)
        self.assertEqual(top.shareOfWarmFloor, 1.0)

    def test_benchmark_emits_cold_warm_and_reuse_signals(self) -> None:
        benchmark = {
            "comparison": {
                "coldA_seconds": 199.2,
                "warmB_seconds": 21.7,
                "unrelatedC_seconds": 21.4,
                "unrelatedC_reuse": "VERIFIED_BUILD",
            }
        }
        signals = signals_from_benchmark(benchmark)
        ids = {s.id for s in signals}
        self.assertIn("ES-01-cold-warm-gap", ids)
        self.assertIn("ES-02-unrelated-change-reuse", ids)
        gap = next(s for s in signals if s.id == "ES-01-cold-warm-gap")
        self.assertAlmostEqual(gap.observedSeconds, 177.5, places=1)
        self.assertEqual(gap.risk, "design")

    def test_report_deduplicates_segments_keeping_largest(self) -> None:
        report = build_signal_report(
            profiles=[
                {"timings": {"frontend_outputs_walk": 11.9}, "evidence": "a.json"},
                {"timings": {"frontend_outputs_walk": 3.0}, "evidence": "b.json"},
            ],
        )
        self.assertEqual(report["schemaVersion"], SIGNAL_SCHEMA)
        self.assertEqual(report["signalCount"], 1)
        self.assertEqual(report["signals"][0]["observedSeconds"], 11.9)

    def test_empty_inputs_is_empty_report(self) -> None:
        report = build_signal_report()
        self.assertEqual(report["signalCount"], 0)
        self.assertEqual(report["signals"], [])


if __name__ == "__main__":
    unittest.main()
