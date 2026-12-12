"""Tests for the quantified execution cost ledger."""

from __future__ import annotations

import unittest
from datetime import datetime, timezone, timedelta

from tooling.acceptance.core.execution_cost_ledger import build_cost_ledger


def iso(offset_seconds: int, base: datetime | None = None) -> str:
    base = base or datetime(2026, 12, 11, 12, 0, 0, tzinfo=timezone.utc)
    return (base + timedelta(seconds=offset_seconds)).isoformat()


def row(gate: str, timings: dict) -> dict:
    return {"gateId": gate, "status": "passed", "timings": timings}


class CostLedgerTests(unittest.TestCase):
    def test_splits_preparation_and_product_from_iso(self) -> None:
        results = [row("g1", {
            "candidate-resolved": iso(0),
            "preflight-ready": iso(5),
            "build-start": iso(10),
            "build-end": iso(200),
            "first-product-action": iso(210),
            "first-receiver-assertion": iso(212),
            "gate-finished": iso(214),
        })]
        ledger = build_cost_ledger(results)
        totals = ledger["totals"]
        self.assertEqual(totals["readinessSeconds"], 5.0)
        self.assertEqual(totals["buildSeconds"], 190.0)
        self.assertEqual(totals["preparationSeconds"], 195.0)
        self.assertEqual(totals["productActionSeconds"], 2.0)
        self.assertEqual(totals["productVerificationSeconds"], 2.0)
        self.assertEqual(totals["productSeconds"], 4.0)
        self.assertEqual(totals["wallSeconds"], 214.0)
        # Preparation dominates: 195 / (195 + 4) ~= 0.9799.
        self.assertAlmostEqual(ledger["preparationShare"], 195 / 199, places=3)
        self.assertEqual(ledger["gateCount"], 1)

    def test_numeric_clock_supported(self) -> None:
        results = [row("g", {
            "build-start": 1000.0, "build-end": 1060.0,
            "first-product-action": 1061.0, "first-receiver-assertion": 1062.0,
        })]
        ledger = build_cost_ledger(results)
        self.assertEqual(ledger["totals"]["buildSeconds"], 60.0)
        self.assertEqual(ledger["totals"]["productActionSeconds"], 1.0)

    def test_mixed_clock_domains_are_not_subtracted(self) -> None:
        results = [row("g", {
            # Executor ISO wall vs subprocess numeric monotonic must not mix.
            "candidate-resolved": iso(0),
            "gate-finished": 9999.0,
            # A coherent numeric pair is still counted.
            "build-start": 10.0, "build-end": 40.0,
        })]
        ledger = build_cost_ledger(results)
        # Mixed-domain wall pair is rejected; the coherent numeric build pair
        # is still counted.
        self.assertEqual(ledger["totals"]["wallSeconds"], 0.0)
        self.assertEqual(ledger["totals"]["buildSeconds"], 30.0)

    def test_negative_segment_dropped(self) -> None:
        results = [row("g", {"build-start": 50.0, "build-end": 10.0})]
        ledger = build_cost_ledger(results)
        self.assertEqual(ledger["totals"]["buildSeconds"], 0.0)
        self.assertEqual(ledger["segments"], [])

    def test_dedupes_rows_per_gate(self) -> None:
        timings = {"build-start": 0.0, "build-end": 30.0}
        results = [
            row("g1", timings),
            row("g1", timings),  # same real run backing two requirements
            row("g2", {"build-start": 0.0, "build-end": 10.0}),
        ]
        ledger = build_cost_ledger(results)
        self.assertEqual(ledger["gateCount"], 2)
        # g1 counted once (30) + g2 (10).
        self.assertEqual(ledger["totals"]["buildSeconds"], 40.0)

    def test_empty_and_missing_timings(self) -> None:
        ledger = build_cost_ledger([])
        self.assertEqual(ledger["gateCount"], 0)
        self.assertIsNone(ledger["preparationShare"])
        self.assertEqual(ledger["totals"]["preparationSeconds"], 0.0)
        self.assertEqual(build_cost_ledger([{"gateId": "g"}])["segments"], [])


if __name__ == "__main__":
    unittest.main()
