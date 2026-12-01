"""Opt-in live model proof within the original Native Models Suite."""

from __future__ import annotations

import hashlib
import os
import secrets
from typing import Any
from urllib.parse import urlparse

from tooling.acceptance.gates.agent.chat_composer_scenarios import (
    _committed_attachment,
    drop_native_file,
)
from tooling.acceptance.gates.agent.chat_model_scenarios import select_model
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, require, wait_until,
)
from tooling.acceptance.gates.agent.workspace_read_journey import _send_and_read


def prepare_live_model(runner: AgentNativeJourney) -> dict[str, str] | None:
    """Prepare the approved existing model once, after the Suite's reset/login."""
    if os.environ.get("PT_ACCEPTANCE_CHAT_LIVE_MODELS") != "1":
        return None
    require(all((runner.provider_id, runner.provider_key, runner.model_id,
                 runner.provider_base_url)), "Approved live model configuration is incomplete")
    endpoint = urlparse(runner.provider_base_url)
    require(endpoint.scheme == "https" and endpoint.hostname
            and endpoint.hostname not in {"localhost", "127.0.0.1", "::1"},
            "Live proof requires the approved vendor HTTPS endpoint")
    require(runner.provider_id not in runner.chat_provider_fixture_ids,
            "The controlled Suite fixture cannot prove a live Provider reply")
    dashboard = runner.dashboard
    dashboard.prepare_existing_live_provider(
        runner.provider_id, runner.provider_key, runner.provider_base_url,
    )
    dashboard.grant_existing_model(runner.provider_id, runner.model_id)
    models = dashboard.api("model/list", {"provider_id": runner.provider_id})["models"]
    candidates = [row for row in models if row.get("model_id") == runner.model_id]
    require(len(candidates) == 1 and candidates[0].get("enabled"),
            "Approved original live model is unavailable")
    projection = runner.harness("reconcileChatSuiteModelProjection")
    pair = {"providerId": runner.provider_id, "modelId": runner.model_id, "enabled": True}
    require(all(pair in projection[key] for key in ("authorityModels", "storeModels")),
            "The Suite actor cannot select the approved live model")
    return {
        "providerId": runner.provider_id, "modelId": runner.model_id,
        "displayName": candidates[0]["display_name"],
    }


def assert_live_attachment_reply(
    result: dict[str, Any], model: dict[str, str],
    native: dict[str, Any], content: str,
) -> dict[str, Any]:
    """Reject fixture replies, leaked prompts and unrelated original resources."""
    require(result.get("state") == "completed", "Live model did not complete the original Turn")
    require(content.strip() and content.strip() not in result["prompt"],
            "File-only marker leaked into the request prompt")
    entry = result["trace"]["entry"]
    turn_id = result["turnId"]
    require(entry["turn"]["turn_id"] == turn_id
            and entry["turn"].get("final_response") == result.get("finalResponse"),
            "Live trace does not match the original completed Turn")
    calls = entry["trace"].get("provider_calls") or []
    require(calls and all(
        row.get("provider") == model["providerId"] and row.get("model")
        for row in calls
    ), "Live response did not use the approved Provider")
    replay = result["readback"]["diagnostics"]["replay"]
    require(replay.get("turnId") == turn_id and replay.get("toolCalls") == [],
            "Attachment proof must consume context directly in the original Turn")
    # The trace records the vendor's response model name, which can differ
    # from the endpoint ID sent in the immutable attempt RuntimeSnapshot.
    attempts = replay.get("attempts") or []
    require(attempts and all(
        row.get("turnId") == turn_id
        and (row.get("runtimeSnapshot") or {}).get("providerId") == model["providerId"]
        and (row.get("runtimeSnapshot") or {}).get("modelId") == model["modelId"]
        for row in attempts
    ), "Live request did not use the approved Provider/model pair")
    dropped = native["dropped"]
    users = [
        row for row in result["history"]["messages"]
        if row.get("turnId") == turn_id and row.get("role") == "user"
    ]
    require(len(users) == 1 and users[0].get("content") == result["prompt"],
            "Live history does not retain the original request")
    committed = _committed_attachment({"messages": users}, dropped["id"])
    digest = hashlib.sha256(content.encode()).hexdigest()
    require(native["dropSha256"] == digest
            and committed.get("checksum") == f"sha256:{digest}"
            and committed.get("object_ref") == dropped["objectRef"]
            and int(committed.get("size_bytes") or 0) == native["dropByteSize"] == len(content.encode()),
            "Live Turn attachment differs from the original dropped file")
    segments = [
        segment for ledger in replay.get("contextLedgers", [])
        for segment in ledger.get("segments", [])
        if segment.get("type") == 11
        and f'attachment:{dropped["id"]}' in segment.get("sourceRefs", [])
        and segment.get("decision") == 1
        and not segment.get("decisionReason")
    ]
    require(bool(segments), "Live ContextLedger omitted the original attachment")
    final = result.get("finalResponse") or ""
    visible = result.get("nativeResponse") or ""
    require(content.strip() in final and content.strip() in visible
            and "".join(final.split()) == "".join(visible.split()),
            "Live model did not return the file-only content on Native Desktop")
    require(any(
        row.get("turnId") == turn_id and row.get("role") == "assistant"
        and row.get("content") == final
        for row in result["history"]["messages"]
    ), "Live history omitted the complete original response")
    return {
        "status": "PASS", "providerId": model["providerId"], "modelId": model["modelId"],
        "turnId": turn_id, "attachmentId": dropped["id"], "checksum": f"sha256:{digest}",
        "byteSize": native["dropByteSize"], "contextIncluded": True,
        "fileOnlyContentReturned": True, "providerCallCount": len(calls),
        "reportedModelIds": sorted({row["model"] for row in calls}),
    }


def live_native_drop(
    runner: AgentNativeJourney, model: dict[str, str],
) -> dict[str, Any]:
    """Use the same Desktop, native drop owner and original Turn readback."""
    runner.click_visible("[data-pt-agent-session-start]", "new live-model attachment Topic")
    select_model(runner, model)
    root = runner.run_root / "composer-fixtures"
    root.mkdir(parents=True, exist_ok=True)
    source = root / "live-attachment.txt"
    content = f"ARK_FILE_ONLY_{secrets.token_hex(16)}\n"
    source.write_text(content)
    native = drop_native_file(runner, source, screenshot="live-native-drop-uploaded")
    result = _send_and_read(
        runner,
        "Read the attached text file from the supplied attachment context. "
        "Return its complete content exactly, without commentary or tool calls.",
        "live-native-drop-reply", wait_until, require, terminal_timeout=240,
    )
    proof = assert_live_attachment_reply(result, model, native, content)
    runner.wait_visible_element(
        f'[data-pt-agent-message-attachment="{native["dropped"]["id"]}"]',
        "original live dropped attachment on its user message",
    )
    return {"proof": proof, "nativeInputs": native, "stationReadback": result}
