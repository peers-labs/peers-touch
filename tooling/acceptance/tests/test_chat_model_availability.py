"""Negative controls for the retained-draft availability proof."""

from __future__ import annotations

import copy
import unittest

from tooling.acceptance.gates.agent.chat_model_scenarios import _assert_availability_draft
from tooling.acceptance.gates.agent.native_agent_runner import JourneyError


class ModelAvailabilityProofTests(unittest.TestCase):
    def setUp(self) -> None:
        self.expected = {
            "selection": {"providerId": "original", "modelId": "same-model-id"},
            "topic": "original-topic",
            "draft": "Unsent text",
            "resources": [{"id": "original-upload", "objectRef": "original-object", "status": "ready"}],
        }
        self.disabled = {
            **copy.deepcopy(self.expected), "disabled": True, "ariaDisabled": "true",
            "recoveryText": "Select an available model to send.",
        }

    def test_retained_unavailable_selection_is_valid(self) -> None:
        self.assertEqual(_assert_availability_draft(
            self.disabled, self.expected, unavailable=True,
        ), self.disabled)

    def test_restoration_requires_send_and_guidance_to_recover(self) -> None:
        restored = {**self.disabled, "disabled": False, "ariaDisabled": "false", "recoveryText": ""}
        _assert_availability_draft(restored, self.expected, unavailable=False)
        with self.assertRaises(JourneyError):
            _assert_availability_draft(self.disabled, self.expected, unavailable=False)

    def test_same_named_provider_fallback_and_draft_loss_are_rejected(self) -> None:
        for key, value in (
            ("selection", {"providerId": "fallback", "modelId": "same-model-id"}),
            ("topic", "replacement-topic"), ("draft", ""),
            ("resources", [{"id": "replacement-upload", "objectRef": "original-object", "status": "ready"}]),
        ):
            with self.subTest(key=key), self.assertRaises(JourneyError):
                _assert_availability_draft(
                    {**self.disabled, key: value}, self.expected, unavailable=True,
                )

    def test_enabled_send_and_hidden_guidance_cannot_prove_denial(self) -> None:
        for key, value in (("disabled", False), ("ariaDisabled", "false"), ("recoveryText", "")):
            with self.subTest(key=key), self.assertRaises(JourneyError):
                _assert_availability_draft(
                    {**self.disabled, key: value}, self.expected, unavailable=True,
                )

    def test_empty_draft_does_not_prove_model_blocks_send(self) -> None:
        empty = {**self.expected, "draft": "", "resources": []}
        with self.assertRaises(JourneyError):
            _assert_availability_draft(
                {**self.disabled, **empty}, empty, unavailable=True,
            )


if __name__ == "__main__":
    unittest.main()
