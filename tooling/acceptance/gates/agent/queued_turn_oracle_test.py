"""Reject lost, substituted, duplicated and reordered original queued work."""

import copy
import hashlib
import unittest

from tooling.acceptance.gates.agent.queued_turn_oracle import (
    assert_fifo_progress, assert_queued_execution,
)


def entry(number=1):
    return {
        "queue_entry_id": f"queue-{number}", "admitted_turn_id": f"turn-{number}",
        "conversation_id": "topic", "agent_id": "agent", "user_input": f"input-{number}",
        "queue_sequence": number, "queue_position": number, "revision": 1,
        "client_capability_session_id": "session", "status": "TURN_QUEUE_STATUS_PENDING",
    }


class PendingFIFOTests(unittest.TestCase):
    def setUp(self):
        self.before = [entry(number) for number in (1, 2, 3)]

    def test_original_pending_queue_and_consumed_prefix_are_valid(self):
        self.assertEqual(assert_fifo_progress(self.before, copy.deepcopy(self.before)), 0)
        suffix = [{**row, "queue_position": row["queue_position"] - 1}
                  for row in self.before[1:]]
        self.assertEqual(assert_fifo_progress(self.before, suffix), 1)
        self.assertEqual(assert_fifo_progress(self.before, []), 3)

    def test_consuming_middle_or_tail_instead_of_fifo_prefix_fails(self):
        for remaining in ([self.before[0], self.before[2]], self.before[:2]):
            with self.subTest(remaining=remaining), self.assertRaises(RuntimeError):
                assert_fifo_progress(self.before, remaining)

    def test_surviving_identity_payload_revision_authority_and_position_cannot_change(self):
        for key, value in (
            ("queue_entry_id", "replacement"), ("admitted_turn_id", "replacement"),
            ("user_input", "rewritten"), ("revision", 2), ("queue_sequence", 9),
            ("client_capability_session_id", "foreign"), ("queue_position", 2),
        ):
            after = copy.deepcopy(self.before)
            after[0][key] = value
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                assert_fifo_progress(self.before, after)

    def test_new_duplicate_reordered_or_missing_admission_evidence_fails(self):
        for after in (self.before + [entry(4)], list(reversed(self.before)),
                      [self.before[0]] * 3):
            with self.subTest(after=after), self.assertRaises(RuntimeError):
                assert_fifo_progress(self.before, after)
        with self.assertRaises(RuntimeError):
            assert_fifo_progress([], [])


class OriginalQueuedExecutionTests(unittest.TestCase):
    def setUp(self):
        self.entry = entry()
        self.replay = {
            "turnId": "turn-1", "conversationId": "topic", "agentId": "agent",
            "status": 11, "attempts": [{"attemptId": "attempt"}], "toolCalls": [],
        }
        self.history = [
            {"turnId": "root", "role": "assistant", "seq": 4,
             "messageId": "root-reply", "content": "done"},
            {"turnId": "turn-1", "role": "user", "seq": 5,
             "messageId": "input", "content": "input-1"},
            {"turnId": "turn-1", "role": "assistant", "seq": 6,
             "messageId": "reply", "content": "completed"},
        ]
        self.requests = [{
            "followUpRequest": False, "lastUserContentSha256": f"root-{number}",
        } for number in range(3)] + [{
            "followUpRequest": False,
            "lastUserContentSha256": hashlib.sha256(b"input-1").hexdigest(),
            "stream": True, "authorizationPresent": True,
            "inputMessages": [{"role": "user", "content": "input-1"}],
        }]

    def check(self, before=None):
        return assert_queued_execution(
            self.entry, self.replay, before or [], self.history, self.requests,
            predecessor_turn_id="root", response="completed",
        )

    def test_completed_original_input_survives_pending_consumption(self):
        self.assertEqual(self.check()["inputMessageId"], "input")
        self.assertEqual(self.check([self.history[1]])["providerRequestIndex"], 3)
        self.requests.insert(1, {"followUpRequest": True})
        self.check()

    def test_missing_duplicate_rewritten_or_foreign_history_fails(self):
        original = copy.deepcopy(self.history)
        invalid = [original[:1], original + [original[1]], original + [original[2]]]
        for key, value in (("content", "rewritten"), ("turnId", "replacement"), ("seq", 3)):
            changed = copy.deepcopy(original)
            changed[1][key] = value
            invalid.append(changed)
        for history in invalid:
            self.history = history
            with self.subTest(history=history), self.assertRaises(RuntimeError):
                self.check()

    def test_replaced_persisted_message_or_repeated_attempt_fails(self):
        with self.assertRaises(RuntimeError):
            self.check([{**self.history[1], "messageId": "original"}])
        self.replay["attempts"].append({"attemptId": "extra"})
        with self.assertRaises(RuntimeError):
            self.check()

    def test_lost_repeated_early_or_rewritten_provider_request_fails(self):
        original = copy.deepcopy(self.requests)
        invalid = [original[:3], original + [original[3]],
                   [original[3], *original[:3]]]
        rewritten = copy.deepcopy(original)
        rewritten[3]["inputMessages"][0]["content"] = "rewritten"
        invalid.append(rewritten)
        duplicated = copy.deepcopy(original)
        duplicated[3]["inputMessages"] *= 2
        invalid.append(duplicated)
        for requests in invalid:
            self.requests = requests
            with self.subTest(requests=requests), self.assertRaises(RuntimeError):
                self.check()


if __name__ == "__main__":
    unittest.main()
