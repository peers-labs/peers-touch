"""Synthetic unit tests for the static evidence gap detector.

Every case uses in-memory bundles or tmp-path fixtures only.  No Gate, host,
build or network action is involved.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from tooling.acceptance.core.evidence_gap_detector import (
    COORDINATE_CLICK_WITHOUT_EXCEPTION,
    evaluate_evidence,
    has_hard_findings,
    load_evidence_bundle,
    MOCK_INJECTION,
    NO_RECEIVER_READBACK,
    SCREENSHOT_ONLY_PROOF,
    SOURCE_BINDING_MISSING,
    STORE_STATE_MUTATION,
    INPUT_WITHOUT_EVENTS,
    STALE_SOURCE_EVIDENCE,
    TECHNIQUE_CARD_MISSING,
    TECHNIQUE_MISMATCH,
    summarize_findings,
)
from tooling.acceptance.core.technique_cards import CLASS_DESKTOP_MESSAGE_SEND, build_technique_card

CANDIDATE_COMMIT = "abc1234def5678"


def card() -> dict:
    return build_technique_card(CLASS_DESKTOP_MESSAGE_SEND)


def clean_bundle() -> dict:
    """A complete real-input + receiver-readback + source-bound bundle."""
    return {
        "status": "passed",
        "sourceCommit": CANDIDATE_COMMIT,
        "actualTechnique": {"driver": "tauri-webdriver", "method": "real-input"},
        "actions": [
            {
                "name": "type and send message",
                "driver": "tauri-webdriver",
                "method": "real-input",
                "identity": "data-action-id",
                "inputEvents": True,
                "events": [
                    {"type": "keydown", "key": "h"},
                    {"type": "input"},
                    {"type": "keyup"},
                ],
            }
        ],
        "readbacks": [
            {"channel": "receiver-ui-readback", "observed": True},
            {"channel": "station-readback", "observed": True},
        ],
        "observations": ["dom-accessibility-readback", "input-state-readback"],
        "evidence": [
            {"kind": "ax-tree", "path": "ax-tree.json"},
            {"kind": "window-screenshot", "path": "final-state.png"},
        ],
        "assertions": [
            {"name": "receiver shows the message", "passed": True, "readback": "receiver-ui-readback"}
        ],
    }


def codes(findings) -> set[str]:
    return {item["code"] for item in findings}


class EvidenceGapDetectorTests(unittest.TestCase):
    def test_clean_real_input_and_readback_has_no_hard_findings(self) -> None:
        findings = evaluate_evidence(clean_bundle(), card(), {"commit": CANDIDATE_COMMIT})
        self.assertEqual(findings, [])
        self.assertFalse(has_hard_findings(findings))
        self.assertFalse(summarize_findings(findings)["formalProvenInvalidated"])

    def test_screenshot_only_proof_fires(self) -> None:
        bundle = {"evidence": [{"kind": "window-screenshot", "path": "only.png"}]}
        findings = evaluate_evidence(bundle, card())
        self.assertIn(SCREENSHOT_ONLY_PROOF, codes(findings))
        finding = next(item for item in findings if item["code"] == SCREENSHOT_ONLY_PROOF)
        self.assertEqual(finding["severity"], "hard")

    def test_screenshot_with_real_action_and_readback_is_not_screenshot_only(self) -> None:
        bundle = clean_bundle()
        findings = evaluate_evidence(bundle, card())
        self.assertNotIn(SCREENSHOT_ONLY_PROOF, codes(findings))

    def test_mock_injection_structured_fires(self) -> None:
        bundle = clean_bundle()
        bundle["mocks"] = ["fetch", "WebSocket"]
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(MOCK_INJECTION, codes(findings))
        self.assertTrue(any(item["severity"] == "hard" for item in findings if item["code"] == MOCK_INJECTION))

    def test_mock_injection_text_pattern_fires(self) -> None:
        bundle = clean_bundle()
        bundle["logs"] = ["gate setup: mock fetch response for /api/messages"]
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(MOCK_INJECTION, codes(findings))

    def test_negated_mock_mention_does_not_fire(self) -> None:
        bundle = clean_bundle()
        bundle["logs"] = ["observation only: without mocking fetch or WebSocket"]
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertNotIn(MOCK_INJECTION, codes(findings))

    def test_store_state_mutation_structured_fires(self) -> None:
        bundle = clean_bundle()
        bundle["storeMutations"] = [{"store": "useChatStore", "mutation": "setMessages"}]
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(STORE_STATE_MUTATION, codes(findings))

    def test_store_state_mutation_text_fires(self) -> None:
        bundle = clean_bundle()
        bundle["logs"] = [
            "shortcut: zustand store.setState({ messages: [seedMessage] }) to emulate the send action"
        ]
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(STORE_STATE_MUTATION, codes(findings))

    def test_input_without_events_structured_fires(self) -> None:
        bundle = clean_bundle()
        bundle["actions"] = [{"method": "set-value", "value": "hello"}]
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(INPUT_WITHOUT_EVENTS, codes(findings))

    def test_input_without_events_text_fires(self) -> None:
        bundle = clean_bundle()
        bundle["actions"] = [{"name": "fill"}]
        bundle["logs"] = ["composer.input.value = 'hello' via native setter; no input events dispatched"]
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(INPUT_WITHOUT_EVENTS, codes(findings))

    def test_no_receiver_readback_fires(self) -> None:
        bundle = {
            "status": "passed",
            "actualTechnique": {"driver": "tauri-webdriver", "method": "real-input"},
            "actions": [
                {"driver": "tauri-webdriver", "method": "real-input", "inputEvents": True,
                 "events": [{"type": "keydown"}, {"type": "input"}]}
            ],
            "observations": [],
            "evidence": [{"kind": "ax-tree"}, {"kind": "window-screenshot"}],
        }
        findings = evaluate_evidence(bundle, card())
        self.assertIn(NO_RECEIVER_READBACK, codes(findings))
        # Sender-side DOM readback alone must not satisfy the receiver rule.
        bundle["observations"] = ["dom-accessibility-readback"]
        findings = evaluate_evidence(bundle, card())
        self.assertIn(NO_RECEIVER_READBACK, codes(findings))

    def test_coordinate_click_without_exception_fires(self) -> None:
        bundle = clean_bundle()
        bundle["actions"].append(
            {"type": "coordinate-click", "coordinate": {"x": 120, "y": 340}}
        )
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(COORDINATE_CLICK_WITHOUT_EXCEPTION, codes(findings))

    def test_coordinate_click_with_full_exception_does_not_fire(self) -> None:
        bundle = clean_bundle()
        bundle["actions"].append(
            {
                "type": "coordinate-click",
                "x": 120,
                "y": 340,
                "semanticUnavailable": True,
                "freshObservability": True,
            }
        )
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertNotIn(COORDINATE_CLICK_WITHOUT_EXCEPTION, codes(findings))

    def test_coordinate_exception_requires_fresh_observability(self) -> None:
        bundle = clean_bundle()
        bundle["coordinateException"] = {"semanticUnavailable": True}
        bundle["actions"].append({"coordinateClick": True, "x": 10, "y": 20})
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(COORDINATE_CLICK_WITHOUT_EXCEPTION, codes(findings))

    def test_stale_source_detected(self) -> None:
        bundle = clean_bundle()
        bundle["sourceCommit"] = "aaaaaaaa1111bbbb"
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(STALE_SOURCE_EVIDENCE, codes(findings))

    def test_matching_short_sha_is_not_stale(self) -> None:
        bundle = clean_bundle()
        bundle["sourceCommit"] = "abc1234"  # 7-char prefix of candidate
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertNotIn(STALE_SOURCE_EVIDENCE, codes(findings))

    def test_missing_source_binding_is_soft(self) -> None:
        bundle = clean_bundle()
        bundle.pop("sourceCommit")
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(SOURCE_BINDING_MISSING, codes(findings))
        soft = next(item for item in findings if item["code"] == SOURCE_BINDING_MISSING)
        self.assertEqual(soft["severity"], "soft")

    def test_card_missing_fires(self) -> None:
        findings = evaluate_evidence(clean_bundle(), None, {"commit": CANDIDATE_COMMIT})
        self.assertIn(TECHNIQUE_CARD_MISSING, codes(findings))

    def test_technique_mismatch_fires(self) -> None:
        bundle = clean_bundle()
        bundle["actualTechnique"] = {"driver": "cdp-webdriver", "method": "real-click"}
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertIn(TECHNIQUE_MISMATCH, codes(findings))
        mismatch = next(item for item in findings if item["code"] == TECHNIQUE_MISMATCH)
        self.assertEqual(mismatch["severity"], "hard")
        self.assertEqual(mismatch["evidence"]["declared"]["driver"], "tauri-webdriver")
        self.assertEqual(mismatch["evidence"]["actual"]["driver"], "cdp-webdriver")

    def test_string_technique_form_matches(self) -> None:
        bundle = clean_bundle()
        bundle["actualTechnique"] = "tauri-webdriver/real-input"
        findings = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        self.assertNotIn(TECHNIQUE_MISMATCH, codes(findings))

    def test_artifact_directory_review(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "result.json").write_text(
                json.dumps({"evidence": [{"kind": "window-screenshot", "path": "shot.png"}]}),
                encoding="utf-8",
            )
            (root / "shot.png").write_bytes(b"\x89PNG\r\n\x1a\nfake")
            loaded = load_evidence_bundle(root)
            self.assertTrue(loaded["evidence"])
            findings = evaluate_evidence(root, card())
            self.assertIn(SCREENSHOT_ONLY_PROOF, codes(findings))

    def test_malformed_evidence_json_raises_typed_error(self) -> None:
        from tooling.acceptance.core.evidence_gap_detector import EvidenceInputError

        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "result.json"
            bad.write_text("{not json", encoding="utf-8")
            with self.assertRaises(EvidenceInputError):
                load_evidence_bundle(bad)

    def test_findings_are_deterministic(self) -> None:
        bundle = clean_bundle()
        bundle["mocks"] = ["fetch"]
        bundle["storeMutations"] = [{"x": 1}]
        first = evaluate_evidence(bundle, card(), {"commit": CANDIDATE_COMMIT})
        second = evaluate_evidence(dict(reversed(list(bundle.items()))), card(), {"commit": CANDIDATE_COMMIT})
        self.assertEqual(first, second)
        codes_ordered = [item["code"] for item in first]
        self.assertEqual(codes_ordered, sorted(codes_ordered))


if __name__ == "__main__":
    unittest.main()
