"""Business oracles for pending FIFO progress and its original execution."""

from __future__ import annotations

import hashlib
from typing import Any


def assert_fifo_progress(
    before: list[dict[str, Any]], after: list[dict[str, Any]],
) -> int:
    """Allow only consumption of an original prefix and position compaction."""
    if not before:
        raise RuntimeError("The original FIFO admission evidence is missing")
    ids = [row["queue_entry_id"] for row in before]
    turns = [row["admitted_turn_id"] for row in before]
    sequences = [row["queue_sequence"] for row in before]
    if (len(set(ids)) != len(ids) or len(set(turns)) != len(turns)
            or not all(ids) or not all(turns)
            or any(left >= right for left, right in zip(sequences, sequences[1:]))
            or [row["queue_position"] for row in before] != list(range(1, len(before) + 1))):
        raise RuntimeError("The original FIFO admission identities or order are invalid")
    consumed = len(before) - len(after)
    if consumed < 0:
        raise RuntimeError("FIFO progress introduced an extra pending entry")
    expected = [
        {**row, "queue_position": row["queue_position"] - consumed}
        for row in before[consumed:]
    ]
    if after != expected:
        raise RuntimeError("FIFO progress replaced, reordered or rewrote an original pending entry")
    return consumed


def assert_queued_execution(
    entry: dict[str, Any],
    replay: dict[str, Any],
    history_before: list[dict[str, Any]],
    history_after: list[dict[str, Any]],
    requests: list[dict[str, Any]],
    *,
    predecessor_turn_id: str,
    response: str,
) -> dict[str, Any]:
    """Require durable original identity, one actual input and one final reply."""
    turn_id, text = entry["admitted_turn_id"], entry["user_input"]
    if (replay["turnId"] != turn_id or replay["conversationId"] != entry["conversation_id"]
            or replay["agentId"] != entry["agent_id"] or replay["status"] != 11
            or len(replay["attempts"]) != 1 or replay.get("toolCalls")):
        raise RuntimeError("Original queued Turn did not complete exactly one terminal attempt")
    users = [row for row in history_after if row["turnId"] == turn_id and row["role"] == "user"]
    replies = [row for row in history_after if row["turnId"] == turn_id and row["role"] == "assistant"]
    if (len(users) != 1 or users[0]["content"] != text or len(replies) != 1
            or replies[0]["content"] != response or not users[0]["messageId"]
            or not replies[0]["messageId"] or users[0]["seq"] >= replies[0]["seq"]):
        raise RuntimeError("Original queued input or completed receiver reply is missing or duplicated")
    originals = [row for row in history_before if row["turnId"] == turn_id and row["role"] == "user"]
    if originals and (len(originals) != 1 or any(
        originals[0][key] != users[0][key] for key in ("messageId", "seq", "content")
    )):
        raise RuntimeError("FIFO execution replaced the original persisted input message")
    if any(row["role"] == "user" and row["content"] == text and row["turnId"] != turn_id
           for row in history_after):
        raise RuntimeError("FIFO execution substituted another Turn for the original input")
    predecessors = [row for row in history_after if row["turnId"] == predecessor_turn_id]
    if not predecessors or max(row["seq"] for row in predecessors) >= users[0]["seq"]:
        raise RuntimeError("Queued input entered receiver history before its original predecessor settled")
    actual = [row for row in requests if not row["followUpRequest"]]
    digest = hashlib.sha256(text.encode()).hexdigest()
    matches = [(index, row) for index, row in enumerate(actual)
               if row["lastUserContentSha256"] == digest]
    if len(matches) != 1 or len(actual) != 4 or matches[0][0] != 3:
        raise RuntimeError("Provider did not receive the original FIFO input once after A and B")
    request = matches[0][1]
    inputs = [row for row in request["inputMessages"] if row["role"] == "user"]
    if (not request["stream"] or not request["authorizationPresent"] or not inputs
            or inputs[-1]["content"] != text
            or sum(row["content"] == text for row in inputs) != 1):
        raise RuntimeError("Actual Provider input changed or duplicated the original queued bytes")
    return {
        "turnId": turn_id, "attemptId": replay["attempts"][0]["attemptId"],
        "inputMessageId": users[0]["messageId"], "replyMessageId": replies[0]["messageId"],
        "inputSeq": users[0]["seq"], "replySeq": replies[0]["seq"],
        "providerRequestIndex": matches[0][0], "inputSha256": digest,
    }
