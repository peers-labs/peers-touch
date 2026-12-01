"""Negative controls for actual vendor consumption of a native dropped file."""

from __future__ import annotations

import copy
import hashlib
import os
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.gates.agent.chat_live_model_scenarios import (
    assert_live_attachment_reply, prepare_live_model,
)
from tooling.acceptance.gates.agent.native_agent_runner import JourneyError


class LiveAttachmentProofTests(unittest.TestCase):
    def setUp(self) -> None:
        self.content = "ARK_FILE_ONLY_unpredictable\n"
        self.model = {"providerId": "ark", "modelId": "approved-model"}
        self.digest = hashlib.sha256(self.content.encode()).hexdigest()
        self.native = {
            "dropped": {"id": "original", "objectRef": "original-object"},
            "dropSha256": self.digest, "dropByteSize": len(self.content.encode()),
        }
        self.result = {
            "state": "completed", "turnId": "turn", "prompt": "Read the attachment.",
            "finalResponse": self.content.strip(), "nativeResponse": self.content.strip(),
            "trace": {"entry": {
                "turn": {"turn_id": "turn", "final_response": self.content.strip()},
                "trace": {"provider_calls": [{"provider": "ark", "model": "approved-model"}]},
            }},
            "readback": {"diagnostics": {"replay": {
                "attempts": [{"turnId": "turn", "runtimeSnapshot": {
                    "providerId": "ark", "modelId": "approved-model",
                }}],
                "turnId": "turn", "toolCalls": [], "contextLedgers": [{"segments": [{
                    "type": 11, "sourceRefs": ["attachment:original"],
                    "decision": 1, "decisionReason": "",
                }]}],
            }}},
            "history": {"messages": [
                {"turnId": "turn", "role": "user", "content": "Read the attachment.",
                 "attachments": [{"attachment_id": "original", "object_ref": "original-object",
                                  "checksum": f"sha256:{self.digest}",
                                  "size_bytes": len(self.content.encode())}]},
                {"turnId": "turn", "role": "assistant", "content": self.content.strip()},
            ]},
        }

    def assert_rejected(self, result: dict) -> None:
        with self.assertRaises(JourneyError):
            assert_live_attachment_reply(result, self.model, self.native, self.content)

    def test_original_live_reply_is_accepted(self) -> None:
        proof = assert_live_attachment_reply(
            self.result, self.model, self.native, self.content,
        )
        self.assertTrue(proof["fileOnlyContentReturned"])
        self.assertEqual(proof["providerId"], "ark")

    def test_fixture_or_empty_provider_trace_cannot_prove_live_reply(self) -> None:
        for calls in ([], [{"provider": "fixture", "model": "approved-model"}],
                      [{"provider": "ark", "model": ""}]):
            result = copy.deepcopy(self.result)
            result["trace"]["entry"]["trace"]["provider_calls"] = calls
            self.assert_rejected(result)

    def test_vendor_response_name_can_differ_from_pinned_request_model(self) -> None:
        result = copy.deepcopy(self.result)
        result["trace"]["entry"]["trace"]["provider_calls"][0]["model"] = "vendor-response-model"
        proof = assert_live_attachment_reply(result, self.model, self.native, self.content)
        self.assertEqual(proof["modelId"], "approved-model")
        self.assertEqual(proof["reportedModelIds"], ["vendor-response-model"])

    def test_missing_or_foreign_pinned_request_cannot_prove_live_reply(self) -> None:
        missing = copy.deepcopy(self.result)
        missing["readback"]["diagnostics"]["replay"]["attempts"] = []
        self.assert_rejected(missing)
        for path, key, value in (
            ("attempt", "turnId", "foreign"),
            ("snapshot", "providerId", "fixture"),
            ("snapshot", "modelId", "replacement"),
        ):
            result = copy.deepcopy(self.result)
            attempt = result["readback"]["diagnostics"]["replay"]["attempts"][0]
            target = attempt if path == "attempt" else attempt["runtimeSnapshot"]
            target[key] = value
            self.assert_rejected(result)

    def test_failed_turn_foreign_trace_and_prompt_leak_are_rejected(self) -> None:
        failed = copy.deepcopy(self.result)
        failed["state"] = "failed"
        self.assert_rejected(failed)
        foreign = copy.deepcopy(self.result)
        foreign["trace"]["entry"]["turn"]["turn_id"] = "other"
        self.assert_rejected(foreign)
        leaked = copy.deepcopy(self.result)
        leaked["prompt"] += self.content
        self.assert_rejected(leaked)

    def test_replaced_or_altered_attachment_cannot_prove_original_bytes(self) -> None:
        for key, value in (("attachment_id", "replacement"), ("object_ref", "replacement"),
                           ("checksum", "sha256:altered"), ("size_bytes", 1)):
            result = copy.deepcopy(self.result)
            result["history"]["messages"][0]["attachments"][0][key] = value
            self.assert_rejected(result)

    def test_omitted_context_foreign_turn_and_tool_lookup_are_rejected(self) -> None:
        for key, value in (("contextLedgers", []), ("turnId", "foreign"),
                           ("toolCalls", [{"toolName": "local_file_read"}])):
            result = copy.deepcopy(self.result)
            result["readback"]["diagnostics"]["replay"][key] = value
            self.assert_rejected(result)
        omitted = copy.deepcopy(self.result)
        segment = omitted["readback"]["diagnostics"]["replay"]["contextLedgers"][0]["segments"][0]
        segment["decisionReason"] = "omitted"
        self.assert_rejected(omitted)
        segment["decisionReason"] = ""
        segment["decision"] = 4
        self.assert_rejected(omitted)

    def test_partial_visible_or_missing_persisted_reply_is_rejected(self) -> None:
        partial = copy.deepcopy(self.result)
        partial["nativeResponse"] = "ARK_FILE_ONLY"
        self.assert_rejected(partial)
        missing = copy.deepcopy(self.result)
        missing["history"]["messages"].pop()
        self.assert_rejected(missing)

    def test_live_setup_is_opt_in_and_rejects_controlled_endpoint(self) -> None:
        runner = SimpleNamespace()
        with patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(prepare_live_model(runner))
        runner = SimpleNamespace(
            provider_id="fixture", provider_key="test-key", model_id="test-model",
            provider_base_url="http://127.0.0.1:8100", dashboard=Mock(),
        )
        with patch.dict(os.environ, {"PT_ACCEPTANCE_CHAT_LIVE_MODELS": "1"}):
            with self.assertRaises(JourneyError):
                prepare_live_model(runner)
        runner.dashboard.api.assert_not_called()


if __name__ == "__main__":
    unittest.main()
