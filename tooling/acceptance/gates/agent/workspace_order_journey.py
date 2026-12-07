"""U07: prove the default native reader against this same Turn's Station ledger."""

from __future__ import annotations

import os
import secrets
from threading import Event
from time import monotonic
from typing import TYPE_CHECKING, Any

from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    prepare_artifact_workspace, _stage_workspace, _native_file_exists,
)
from tooling.acceptance.gates.agent.workspace_read_journey import (
    COMPOSER, DESKTOP_OWNER, READ_TOOL, SUCCEEDED, _has_file_bytes, _read_result, _send_and_read, _workspace_ref,
)
from tooling.acceptance.gates.chat.native_transcript_policy import (
    prove_message_actions, prove_saved_messages_scroll, prove_scroll, prove_structural_borders,
)

if TYPE_CHECKING:
    from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney

LIST_TOOL = "local_workspace_list"
MARKERS = ("核对说明甲", "查找说明乙", "最终结论")
TRANSCRIPT = '[data-pt-agent-conversation] .pt-scrollarea[role="region"]'


def ordered_facts(deliveries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Join original text deltas without crossing a visible tool boundary."""
    facts: list[dict[str, Any]] = []
    previous = 0
    for delivery in deliveries:
        seq = delivery["sequence"]
        if seq <= previous:
            raise ValueError("Station catch-up is not strictly ordered")
        previous = seq
        raw = delivery["rawPayload"]
        data = raw["data"]
        if not isinstance(data, dict):
            continue
        event_type = raw["eventType"]
        if event_type == "text" and data.get("text"):
            if facts and facts[-1]["kind"] == "text":
                facts[-1]["text"] += data["text"]
                facts[-1]["sequences"].append(seq)
            else:
                facts.append({"kind": "text", "text": data["text"], "sequences": [seq]})
        if event_type in {"tool_call", "tool_result"}:
            facts.append({
                "kind": event_type,
                "callId": data.get("toolCallId") or data.get("tool_call_id"),
                "toolName": data.get("toolName") or data.get("tool_name"),
                "sequences": [seq],
            })
    return facts


def _reader(runner: AgentNativeJourney, turn_id: str) -> dict[str, Any] | None:
    return runner.driver.execute_script(
        """
        const panel = document.querySelector('[data-pt-agent-ordered-reading="'
          + CSS.escape(arguments[0]) + '"]');
        if (!panel || !panel.getClientRects().length) return null;
        return {
          phase: panel.dataset.ptAgentOrderedReadingState,
          attemptId: panel.dataset.ptAgentOrderedReadingAttempt,
          recordOpen: panel.querySelector('[data-turn-record]')?.open ?? false,
          rows: [...panel.querySelectorAll('li[data-pt-agent-ordered-reading-kind], [data-pt-agent-ordered-reading-answer]')]
            .map(node => ({
              kind: node.dataset.ptAgentOrderedReadingKind,
              sequence: Number(node.dataset.ptAgentOrderedReadingSequence),
              lastSequence: Number(node.dataset.ptAgentOrderedReadingLastSequence),
              callId: node.dataset.ptAgentOrderedReadingCall || null,
              text: node.dataset.ptAgentOrderedReadingKind === 'tool_call'
                ? node.querySelector('.ptc-agent-tool-call-name')?.innerText ?? ''
                : node.innerText,

            })),
        };
        """,
        turn_id,
    )


def _matches(actual: dict[str, Any], facts: list[dict[str, Any]], require: Any, *, partial=False):
    if "recordOpen" in actual:
        require(actual["recordOpen"] is False, "Process record did not start folded")
    rows = actual["rows"]
    require(bool(rows) and (partial or len(rows) == len(facts)), "Default reader lost or added rows")
    require(len(rows) <= len(facts), "Default reader duplicated a visible event")
    for visible, fact in zip(rows, facts):
        require(
            visible["kind"] == fact["kind"] and visible["sequence"] == fact["sequences"][0]
            and (
                "".join(fact["text"].split()).startswith("".join(visible["text"].split()))
                if partial and fact["kind"] == "text" else
                "".join(visible["text"].split()) == "".join(fact["text"].split())
                if fact["kind"] == "text" else
                visible["callId"] == fact["callId"] and fact["toolName"] in visible["text"]
            ),
            "Default reader disagrees with the same original Station event",
        )


def _hover_message(runner, selector):
    from selenium.webdriver.common.by import By
    from tooling.acceptance.drivers.native.base import MouseAction
    from tooling.acceptance.drivers.native.element_click import NativeElementClick

    adapter = runner.runtime_binding.native_adapter
    element = runner.driver.find_element(By.CSS_SELECTOR, selector)
    point = NativeElementClick(adapter, lambda: runner.tauri_driver.process_id).target_point(
        runner.driver, element.id,
    )
    adapter.post_mouse((MouseAction.MOVE,), point)


def _verify_reader_actions(runner, turn, facts, calls, wait_until, require):
    message = (
        f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn["turnId"]}"]'
        '[data-pt-turn-tail="true"]'
    )
    _hover_message(runner, message)
    runner.click_visible(f'{message} [data-pt-message-action="copy"]', "copy default ordered reading")
    copied = runner.driver.execute_async_script(
        "const done = arguments[arguments.length - 1];"
        "navigator.clipboard.readText().then(done, error => done({error: String(error)}));"
    )
    require(isinstance(copied, str), "Native copy did not write readable bytes")
    expected_answer = facts[-1]["text"] if facts and facts[-1]["kind"] == "text" else ""
    require(copied == expected_answer, "Native copy differs from the visible final answer")
    runner.click_visible(f'{message} [data-pt-message-actions-more]', "open default reading actions")
    runner.click_visible('[role="menuitem"][data-action-id="export"]', "export default ordered reading")
    def read_export():
        value = runner.driver.execute_async_script(
            "const done = arguments[arguments.length - 1];"
            "navigator.clipboard.readText().then(done, () => done(null));"
        )
        return value if isinstance(value, str) and value.startswith("# Assistant Response\n\n") else None

    exported = wait_until(read_export, "exported ordered reading bytes")
    cursor = 0
    for row in facts:
        token = row["text"] if row["kind"] == "text" else (
            f'**Tool: {row["toolName"]}**' if row["kind"] == "tool_call"
            else f'Result ({row["toolName"]}):'
        )
        found = exported.find(token, cursor)
        require(found >= cursor, "Export lost the retained process order or final answer")
        cursor = found + len(token)
    runner.click_visible(f'{message} [data-turn-record] summary', "expand original process record")
    require(runner.driver.execute_script(
        "const record = document.querySelector(arguments[0]);"
        "return record?.open && getComputedStyle(record).borderBottomWidth === '1px';",
        f'{message} [data-turn-record]',
    ), "Expanded process lacks its structural divider")
    for call in calls:
        selector = f'{message} [data-pt-agent-tool-call="{call["toolCallId"]}"]'
        require(len(runner.driver.find_elements("css selector", selector)) == 1,
                "The ordered reader duplicated a durable tool card")
        runner.click_visible(f'{selector} [data-pt-agent-tool-call-toggle]', "inspect original tool details")
        detail = runner.wait_visible_element(selector, "original tool card details")
        require(call["toolName"] in detail["text"], "Tool details lost the original call identity")
    runner.journey_evidence["orderedReadingActions"] = {
        "turnId": turn["turnId"], "copied": copied, "exported": exported,
        "toolCallIds": [call["toolCallId"] for call in calls],
    }


def _verify_attempt_and_code(runner, root, wait_until, require):
    """Retry an actual failed continuation and fence its former tool rows."""
    from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession
    from tooling.acceptance.gates.agent.clarification_restore_journey import choose_fixture_model
    from tooling.acceptance.gates.agent.governed_tool_development import OpenAIProviderFixture, RemoteProviderBridge
    from tooling.acceptance.gates.agent.native_agent_runner import model_capability_config

    after_marker = f"原件批次-{secrets.token_hex(6)}"
    path = root / "attempt.txt"
    runner.runtime_binding.create_native_fixture_file(
        runner.client["id"], path, (after_marker + "\n").encode(),
    )
    fixture = OpenAIProviderFixture(
        tool_name=READ_TOOL, tool_arguments={"path": "attempt.txt"}, expected_tool_result="content",
    )
    runner.minimum_provider_fixture = fixture
    fixture.start()
    runner.minimum_provider_bridge = RemoteProviderBridge(
        runner.profile_env["PT_STATION_DEPLOY_ENV"], artifact_prefix="u07-attempt-reading",
    )
    endpoint = runner.minimum_provider_bridge.start(fixture.port, runner.runtime_manifest["runId"])
    if getattr(runner, "dashboard", None) is None:
        runner.dashboard = ChatDashboardSession(runner)
        runner.dashboard.start()
    provider_id, model_id, display = f"u07-attempt-{secrets.token_hex(6)}", "u07-reading", "U07 原件读取"
    runner.dashboard.create_fixture(provider_id, display, endpoint, fixture.api_key, {
        "model_id": model_id, "display_name": display, "enabled": True, "context_window": 8192,
        "capabilities": model_capability_config({"native-tools": True, "streaming": True}),
    })
    runner.harness("reconcileChatSuiteModelProjection")
    runner.harness("setAgentThinkingMode", {
        "agentId": runner.lifecycle_fixture_ids[-1], "thinkingMode": "auto",
    })
    runner.click_visible("[data-pt-agent-session-start]", "new owned Topic for the attempt boundary")
    choose_fixture_model(runner, {"providerId": provider_id, "modelId": model_id, "displayName": display})
    gate = Event()
    fixture.server.response_gate = gate
    fixture.server.response_gate_phase = "continuation"
    fixture.server.response_gate_timeout_seconds = 60

    def actual_code(payload):
        results = [row for row in payload.get("messages", []) if row.get("role") == "tool"]
        if not results:
            raise ValueError("Original file read result is required")
        raw = results[-1].get("content", "")
        # The original Provider adapter prefixes tool content with its name.
        # Inspect those actual request bytes before checking the file payload.
        if isinstance(raw, str):
            raw = raw.removeprefix(f"[{READ_TOOL}] ")
        value = _read_result(raw)
        content = value.get("content")
        if not isinstance(content, str) or content.strip() != after_marker:
            raise ValueError("Original file bytes differ")
        return f"新尝试的原件代码：\n```python\nprint({content.strip()!r})\n```"

    fixture.server.terminal_content = actual_code
    stopped = {}

    def fail_after_real_read(snapshot):
        operation = snapshot.get("operation") or {}
        if stopped or operation.get("runState") in {"completed", "failed", "cancelled", "interrupted"}:
            return
        reading = _reader(runner, operation.get("turnId", ""))
        if not reading or not any(row["kind"] == "tool_result" for row in reading["rows"]):
            return
        stopped.update(reading)
        runner.screenshots["default-reader-before-continuation-failure"] = runner.driver.get_screenshot_as_png()
        fixture.server.failure_status = 429
        fixture.server.rate_limit_retry_after_seconds = 1
        gate.set()

    prompt = "Use local_file_read to read attempt.txt and return the original file as a Python print code block."
    try:
        turn = _send_and_read(runner, prompt, "ordered-failed-attempt", wait_until, require,
                              terminal_timeout=100, on_progress=fail_after_real_read)
    finally:
        gate.set()
    require(turn["state"] == "failed" and stopped.get("attemptId") and stopped["rows"],
            "The controlled continuation fault did not settle the observed original attempt")
    retry_delay_ms = int((turn["assistant"].get("typedError") or {}).get("details", {}).get(
        "retry_after_ms", "0",
    ))
    require(retry_delay_ms > 0, "Original rate-limit failure has no Retry-After")
    failure_observed_at = monotonic()
    retry_not_before = failure_observed_at + retry_delay_ms / 1000
    first = runner.harness("getWorkspaceOrderReplay", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    }, timeout=125)
    fixture.server.failure_status = None
    fixture.server.response_gate = None
    message = f'[data-pt-agent-message-id="{turn["assistant"]["id"]}"]'
    wait_until(lambda: monotonic() >= retry_not_before and runner.driver.execute_script(
        "const button = document.querySelector(arguments[0]); return button && !button.disabled;",
        f'{message} [data-pt-message-action="retry"]',
    ), "original rate-limit retry window ends", timeout=10)
    runner.journey_evidence["orderedRetryWait"] = {
        "retryAfterMs": retry_delay_ms,
        "observedWaitMs": round((monotonic() - failure_observed_at) * 1000),
        "source": "original failed attempt typed error",
    }
    _hover_message(runner, message)
    runner.click_visible(f'{message} [data-pt-message-action="retry"]', "retry the same failed Turn")

    def retried():
        snapshot = runner.runtime_snapshot()
        operation = snapshot.get("operation") or {}
        reader = _reader(runner, turn["turnId"])
        runner.dom_evidence["orderedRetryProgress"] = {
            "operation": operation, "assistant": snapshot.get("assistant"), "reader": reader,
        }
        if operation.get("turnId") != turn["turnId"] or not reader:
            return None
        if reader["attemptId"] == stopped["attemptId"] or reader["phase"] != "ready":
            return None
        return snapshot if operation.get("runState") == "completed" else None

    try:
        snapshot = wait_until(retried, "same Turn's completed new attempt", timeout=40)
    except Exception:
        runner.journey_evidence["orderedRetryProviderRequests"] = fixture.snapshot()
        runner.station_readback["orderedRetryHistory"] = runner.conversation_readback(turn["conversationId"])
        runner.station_readback["orderedRetryDiagnostics"] = runner.harness(
            "getWorkspaceOrderReadingDiagnostics",
            {"conversationId": turn["conversationId"], "turnId": turn["turnId"]},
        )
        raise
    reading = _reader(runner, turn["turnId"])
    old_calls = {row["callId"] for row in stopped["rows"] if row["kind"] == "tool_call"}
    require(after_marker in str(reading["rows"])
            and not any(row["callId"] in old_calls for row in reading["rows"] if row["kind"] != "text"),
            "The new attempt's native reader retained former attempt tool rows")
    evidence = runner.harness("getFoundationTurnEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })
    attempts = evidence["diagnostics"]["replay"]["attempts"]
    require(len(attempts) == 2 and reading["attemptId"] == attempts[-1]["attemptId"],
            "Retry did not bind the second persisted attempt")
    second = runner.harness("getWorkspaceOrderReplay", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    }, timeout=125)
    require(all(row["rawPayload"]["data"].get("attemptId") == reading["attemptId"] for row in second),
            "Current replay mixed the old and new attempts")
    current = runner.driver.execute_script("""
        const node = [...document.querySelectorAll('[data-pt-agent-message="assistant"]')]
          .find(n => n.dataset.ptAgentTurnId === arguments[0] && n.dataset.ptTurnTail === 'true');
         const actions = [...(node?.querySelectorAll('.sc-code-actions .pt-button, .sc-artifact-block__actions .pt-button') ?? [])]
           .filter(button => button.getClientRects().length)
           .map(button => ({id: button.dataset.actionId, text: button.textContent,
             width: button.clientWidth, height: button.clientHeight,
             scrollWidth: button.scrollWidth, scrollHeight: button.scrollHeight}));
         return {id: node?.dataset.ptAgentMessageId, code: node?.querySelector('pre code')?.textContent,
           terminalStatus: node?.dataset.ptAgentTerminalStatus,
           errorType: node?.dataset.ptAgentErrorType,
           errorNodes: node?.querySelectorAll('[data-pt-agent-message-error-text]').length,
           actions};
    """, turn["turnId"])
    runner.dom_evidence["orderedRetryPresentation"] = current
    require(current.get("id") and current.get("code") and after_marker in current["code"],
            "The original Markdown code block lost actual file bytes")
    require(current.get("terminalStatus") == "completed"
            and not current.get("errorType") and current.get("errorNodes") == 0,
            "The successful new attempt still displays the former failure")
    require(len(current.get("actions") or []) >= 2
            and all(action["scrollWidth"] <= action["width"] + 2
                    and action["scrollHeight"] <= action["height"] + 2
                    for action in current["actions"]),
            "The visible code action labels are clipped or vertically wrapped")
    # Observe the existing code action's real Blob/download without replacing
    # the callback or injecting a code result into the product.
    runner.driver.execute_script("""
        const original = URL.createObjectURL;
        window.__ptU07CodeDownloads = [];
        URL.createObjectURL = function(blob) {
          blob.text().then(text => window.__ptU07CodeDownloads.push({text, type: blob.type}));
          return original.call(this, blob);
        };
    """)
    tail = f'[data-pt-agent-message-id="{current["id"]}"]'
    binding, actor = runner.runtime_binding, runner.client["id"]
    export_path = binding.native_actor_root(actor) / "agent-code-block.py"
    require(not _native_file_exists(runner, export_path), "The native code export destination already exists")
    runner.click_visible(f'{tail} [data-action-id="code-block-export"]', "export the actual ordered code segment")
    downloaded = wait_until(
        lambda: runner.driver.execute_script("return window.__ptU07CodeDownloads[0] ?? null"),
        "original code export Blob",
    )
    require(downloaded["text"].strip() == current["code"].strip(),
            "The code export changed the original segment bytes")
    saved = wait_until(lambda: binding.read_native_file(actor, export_path), "actual WebKit code export bytes")
    require(saved.decode("utf-8").strip() == current["code"].strip(),
            "The native exported file changed the original segment bytes")
    feedback = runner.harness("submitFoundationFeedback", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
        "assistantMessageId": current["id"], "signal": "positive",
        "idempotencyKey": f"u07-feedback-{secrets.token_hex(6)}",
    })
    durable = runner.harness("getFoundationTurnEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })
    feedback_rows = durable["feedback"].get("feedback") or []
    require(any(row.get("assistantMessageId") == current["id"] and row.get("turnId") == turn["turnId"]
                for row in feedback_rows), "Feedback did not retain the native final assistant message ID")
    runner.screenshots["default-reader-new-attempt-code"] = runner.driver.get_screenshot_as_png()
    runner.click_visible(f'{tail} [data-action-id="code-block-run"]', "send the actual code through its original action")

    def code_admitted():
        operation = runner.runtime_snapshot().get("operation") or {}
        if operation.get("turnId") not in {None, "", turn["turnId"]}:
            return operation
        return None

    code_turn = wait_until(code_admitted, "code action's new admitted Turn", timeout=45)
    def code_settled():
        snapshot = runner.runtime_snapshot()
        operation = snapshot.get("operation") or {}
        return snapshot if operation.get("turnId") == code_turn["turnId"] and operation.get("runState") \
            in {"completed", "failed", "cancelled", "interrupted"} else None

    wait_until(code_settled,
               "code action to settle", timeout=180)
    history = runner.conversation_readback(turn["conversationId"])
    user = [row for row in history["messages"] if row.get("role") == "user"
            and row.get("turnId") == code_turn["turnId"]]
    require(len(user) == 1 and current["code"].strip() in user[0]["content"],
            "The code action sent a different segment or duplicated its input")
    runner.journey_evidence["orderedAttemptAndCode"] = {
        "turnId": turn["turnId"], "oldAttempt": stopped["attemptId"],
        "newAttempt": reading["attemptId"], "oldReplay": first, "newReplay": second,
        "reader": reading, "code": current["code"], "download": downloaded,
        "feedback": feedback, "durableFeedback": feedback_rows, "codeTurn": code_turn, "codeInput": user[0],
        "providerRequests": fixture.snapshot(),
    }
    _verify_long_reading(runner, fixture, after_marker, wait_until, require)


def _verify_long_reading(runner, fixture, original_marker, wait_until, require):
    """Measure actual native streaming/paint through this same Provider owner."""
    paragraphs = [f"Entry {index:03}: verified." for index in range(200)]
    body = original_marker + "\n\n" + "\n\n".join(paragraphs)
    fixture.server.terminal_only = True
    fixture.server.terminal_content = body
    fixture.server.terminal_chunk_chars = 1
    fixture.server.terminal_chunk_delay_seconds = 0.001
    offset = len(fixture.snapshot())
    runner.driver.execute_script("""
      const start = performance.now();
      const timing = {firstVisibleMs: null, lastMutationMs: null, mutations: 0, longestVisibleText: 0};
      const errors = [];
      const onError = (event) => {
        if (errors.length) return;
        const error = {message: event.message, stack: event.error?.stack,
          filename: event.filename, lineno: event.lineno};
        errors.push(error);
        const invoke = window.__TAURI_INTERNALS__?.invoke;
        if (invoke) Promise.resolve(invoke('frontend_log', {
          input: {level: 'error', tag: 'acceptance-u07',
            message: 'Native long reading failed', data: JSON.stringify(error)},
        })).catch(() => {});
      };
      window.addEventListener('error', onError, true);
      const observer = new MutationObserver(() => {
        const nodes = [...document.querySelectorAll('[data-pt-agent-ordered-reading-kind="text"]')];
        const node = nodes.find(n => n.textContent.startsWith(arguments[0]) && n.getClientRects().length);
        if (!node) return;
        const elapsed = performance.now() - start;
        timing.firstVisibleMs ??= elapsed;
        timing.lastMutationMs = elapsed;
        timing.mutations += 1;
        timing.longestVisibleText = Math.max(timing.longestVisibleText, node.textContent.length);
      });
      observer.observe(document.body, {subtree: true, childList: true, characterData: true});
      window.__ptU07LongReading = {timing, observer, start, errors, onError};
    """, original_marker)

    def check_renderer():
        errors = runner.driver.execute_script("return window.__ptU07LongReading?.errors ?? []")
        if errors:
            runner.journey_evidence["orderedNativeReadingErrors"] = errors
            require(False, f"Native long reading renderer failed: {errors}")

    try:
        turn = _send_and_read(
            runner, "Read the original batch as 200 verified entries.",
            "ordered-long-native-turn", wait_until, require, terminal_timeout=80,
            before_observe=check_renderer,
        )
        reading = _reader(runner, turn["turnId"])
        require(reading and reading["phase"] == "ready" and len(reading["rows"]) == 1
                and "".join(reading["rows"][0]["text"].split()) == "".join(body.split()),
                "Long native reading lost or duplicated actual streamed text")
        painted = runner.driver.execute_async_script("""
          const turnId = arguments[0], done = arguments[arguments.length - 1];
          requestAnimationFrame(() => requestAnimationFrame(() => {
            const root = document.querySelector('[data-pt-agent-ordered-reading="' + CSS.escape(turnId) + '"]');
            done({...window.__ptU07LongReading.timing,
              verifiedAfterPaintMs: performance.now() - window.__ptU07LongReading.start,
              paragraphs: root?.querySelectorAll('p').length ?? 0});
          }));
        """, turn["turnId"])
        requests = [row for row in fixture.snapshot()[offset:] if not row["followUpRequest"]]
        require(turn["state"] == "completed" and turn["finalResponse"] == body
                and painted["paragraphs"] == 201 and painted["firstVisibleMs"] is not None
                and requests and requests[0].get("terminalDeltaCount") == len(body),
                "Long Turn was not visibly streamed and painted through the original Provider")
        runner.journey_evidence["orderedNativeReadingCost"] = {
            "turnId": turn["turnId"], "attemptId": reading["attemptId"],
            "textCharacters": len(body), "paragraphCount": 201,
            "providerDeltaCount": len(body), "nativeTiming": painted,
            "providerStreamDurationMs": requests[0]["terminalStreamDurationMs"],
            "scope": "native 200-entry Markdown stream; not the separate reducer's 200 tool rows",
        }
        runner.screenshots["default-reader-long-turn"] = runner.driver.get_screenshot_as_png()
        runner.journey_evidence["transcriptPolicy"]["agentLong"] = prove_scroll(
            runner, TRANSCRIPT, "agent-long", wait_until, require, overflow=True,
        )
    finally:
        runner.driver.execute_script("""
          window.__ptU07LongReading?.observer.disconnect();
          if (window.__ptU07LongReading) {
            window.removeEventListener('error', window.__ptU07LongReading.onError, true);
          }
        """)
        fixture.server.terminal_chunk_chars = 0
        fixture.server.terminal_chunk_delay_seconds = 0


def _verify_account_reading(runner, original_turn, wait_until, require):
    from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
    agent_id = runner.lifecycle_fixture_ids[-1]
    runner.switch_topic_isolation_actor(secondary=True)
    try:
        runner.navigate_and_configure(secondary_topic_actor=True)
        runner.click_visible("[data-pt-agent-session-start]", "second account's own draft")
        draft = f"第二账号原稿-{secrets.token_hex(6)}"
        runner.set_input_value(COMPOSER, draft, "second actor draft")
        before = runner.harness("getWorkspaceOrderAccountDiagnostics")
        require(before["scope"]["actorId"] == runner.secondary_actor["ptid"]
                and not any(original_turn["turnId"] in key for key in before["records"])
                and not runner.driver.find_elements("css selector",
                    f'[data-pt-agent-ordered-reading="{original_turn["turnId"]}"]'),
                "Former account reading survived the native account switch")
        runner.screenshots["default-reader-second-account"] = runner.driver.get_screenshot_as_png()
        runner.journey_evidence["orderedReadingSecondAccount"] = before
    finally:
        runner.switch_topic_isolation_actor(secondary=False)
        runner.navigate_and_configure()
        runner.select_agent_chat(agent_id)
        select_topic(runner, original_turn["conversationId"])
    reading = wait_until(lambda: (
        record if (record := _reader(runner, original_turn["turnId"])) and record["phase"] == "ready" else None
    ), "original actor's own reading after returning", timeout=40)
    require(reading["attemptId"], "The restored native reading lacks its attempt identity")


def run_workspace_file_links(runner: AgentNativeJourney, wait_until: Any, require: Any) -> None:
    """Incremental U07 slice: actual read receipt, answer links and native File Dock."""
    root = runner.run_root / "u07-file-links"
    root.mkdir()
    name = f"purchase-{secrets.token_hex(5)}.txt"
    content = f"本轮采购记录：{secrets.token_hex(8)}\n"
    (root / name).write_text(content, encoding="utf-8")
    root = _stage_workspace(runner, root)
    def prepare_live_model():
        runner.step("prepare_existing_live_model_access", runner.configure_provider)
        return {"providerId": runner.provider_id, "modelId": runner.model_id}

    device = prepare_artifact_workspace(
        runner, root, wait_until, require, include_write=False,
        setup_model=prepare_live_model, thinking_mode="auto",
    )
    turn = _send_and_read(
        runner, f"必须实际用 local_file_read 读取 {name}，然后只回答一句 Markdown：已核对 [{name}]({name})。不要修改文件。",
        "answer-file-links", wait_until, require, terminal_timeout=120,
    )
    require(turn["state"] == "completed", "File links require an actual completed Turn")
    require(_has_file_bytes(turn, f"{_workspace_ref(root, runner.actor_ptid, device['device_id'])}/{name}", content),
            "The original device did not read the actual fixture bytes")
    message = f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn["turnId"]}"][data-pt-turn-tail="true"]'
    inline = f'{message} [data-turn-answer] a[data-pt-mention="{name}"]'
    reference = f'{message} [data-pt-agent-file-reference]'
    runner.wait_visible_element(inline, "actual receipt-bound answer href")
    runner.driver.execute_script("document.querySelector(arguments[0]).scrollIntoView({block:'center'})", reference)
    runner.wait_visible_element(reference, "same file below the final answer")
    facts = runner.driver.execute_script("""
      const node = document.querySelector(arguments[0]);
      const record = node.querySelector('[data-turn-record]');
      const answer = node.querySelector('[data-turn-answer]');
      const result = node.querySelector('[data-pt-agent-result-references]');
      const summary = record?.querySelector('summary');
      return {
        duration: summary?.querySelector('.pt-turn-transcript__duration')?.textContent,
        trailingChevron: !!summary?.querySelector('.pt-turn-transcript__duration + .pt-turn-transcript__chevron'),
        summary: summary?.textContent, folded: !record?.open,
        divider: record && getComputedStyle(record).borderBottomColor,
        belowAnswer: !!(answer.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING),
        inline: answer.querySelector('a')?.getAttribute('href'),
        result: result.querySelector('a')?.getAttribute('href'),
        count: result.querySelectorAll('a').length
      };
    """, message)
    require(facts["duration"] and facts["trailingChevron"] and facts["folded"]
            and "Turn record" not in facts["summary"] and "Turn 记录" not in facts["summary"],
            "The native disclosure does not show only real working time and trailing chevron")
    require(facts["divider"] == "rgb(47, 106, 80)" and facts["belowAnswer"]
            and facts["inline"] == facts["result"] and facts["count"] == 1,
            "The native answer/reference layout lost its pine divider or original href")
    runner.screenshots["five-blocks-native-folded"] = runner.driver.get_screenshot_as_png()
    for selector, label in ((inline, "answer"), (reference, "deliverable")):
        runner.driver.execute_script("document.querySelector(arguments[0]).scrollIntoView({block:'center'})", selector)
        runner.click_visible(selector, f"open original native file from {label}")
        preview = wait_until(lambda: runner.driver.execute_script("""
          const node = document.querySelector('[data-pt-workspace-file-content]');
          return node?.getClientRects().length && node.textContent.includes(arguments[0])
            ? node.textContent : null;
        """, content.strip()), "current native file bytes in the original File Dock", timeout=30)
        require(content.strip() in preview, "Native file navigation did not read the actual file")
        runner.screenshots[f"five-blocks-native-{label}-file-open"] = runner.driver.get_screenshot_as_png()
    runner.dom_evidence["fileLinks"] = facts
    runner.assertions.append({"id": "U07-file-links", "status": "pass",
        "detail": "Actual read receipt supplies identical answer/deliverable hrefs; both open current native bytes."})
    if os.environ.get("PT_AGENT_WORKSPACE_ORDER_CASE") == "file-links":
        runner.journey_evidence["verificationScope"] = "Incremental U07 file-links slice; prior unrelated U07 cases were not rerun."


def run_workspace_order(runner: AgentNativeJourney, wait_until: Any, require: Any) -> None:
    case = os.environ.get("PT_AGENT_WORKSPACE_ORDER_CASE", "").strip()
    if case:
        require(case == "file-links" and os.environ.get("PT_ACCEPTANCE_EXECUTION_POLICY") == "development",
                "An incremental U07 slice requires explicit development policy and a known case")
        run_workspace_file_links(runner, wait_until, require)
        return
    # Shared Topic/window actions depend on the runner; load them only once the
    # original command entry has finished importing its Journey owners.
    from tooling.acceptance.gates.agent.chat_topic_scenarios import select_topic
    from tooling.acceptance.gates.agent.window_close_restore_journey import native_windows

    root = runner.run_root / "u07-purchase"
    root.mkdir()
    catalog = root / "catalog"
    catalog.mkdir()
    expected_file = f"purchase-{secrets.token_hex(5)}.txt"
    item = f"批次-{secrets.token_hex(5)}"
    source = f"实际采购批次：{item}\n"
    (root / "brief.md").write_text(source, encoding="utf-8")
    (catalog / expected_file).write_text("本轮只需要确认文件名。\n", encoding="utf-8")
    root = _stage_workspace(runner, root)

    def prepare_live_model():
        runner.step("prepare_existing_live_model_access", runner.configure_provider)
        return {"providerId": runner.provider_id, "modelId": runner.model_id}

    device = prepare_artifact_workspace(
        runner, root, wait_until, require, include_list=True, include_write=False,
        setup_model=prepare_live_model, thinking_mode="auto",
    )
    runner.journey_evidence["transcriptPolicy"] = {"agentEmpty": prove_scroll(
        runner, TRANSCRIPT, "agent-empty", wait_until, require, overflow=False,
    )}
    streaming: dict[str, Any] = {}
    disconnected: dict[str, Any] = {}
    recovered: dict[str, Any] = {}

    def progress(snapshot):
        operation = snapshot.get("operation") or {}
        turn_id = operation.get("turnId")
        if not turn_id or operation.get("runState") in {"completed", "failed", "cancelled", "interrupted"}:
            return
        reader = _reader(runner, turn_id)
        if not reader or not any(MARKERS[0] in row["text"] for row in reader["rows"]):
            return
        if not disconnected:
            streaming.update(reader)
            runner.dom_evidence["defaultReadingTimepoints"] = {"live": dict(reader)}
            runner.screenshots["default-reader-live"] = runner.driver.get_screenshot_as_png()
            disconnected.update(runner.harness("disconnectWorkspaceOrderTransport", {
                "conversationId": operation["conversationId"], "turnId": turn_id,
            }))
            runner.dom_evidence["defaultReadingTimepoints"]["disconnect"] = dict(disconnected)
        elif reader["phase"] == "ready" and reader["rows"] != streaming["rows"]:
            recovered.update(reader)
            runner.dom_evidence["defaultReadingTimepoints"]["replayed"] = dict(reader)
            runner.screenshots["default-reader-replayed-live"] = runner.driver.get_screenshot_as_png()

    turn = _send_and_read(
        runner,
        "在同一轮中实际完成以下全部步骤，不等用户回复，不以计划或口头承诺结束。"
        "必须实际调用两次工具，然后给出已核对的结论。"
        "第一步，用 local_file_read 读取 brief.md。读到后，在下一次工具调用之前先输出"
        "一条普通可见的说明，以“核对说明甲：”开头，包含实际采购批次；"
        "紧接着必须实际发出第二个工具调用，不能只说接下来准备查找。"
        "第二步，实际调用 local_workspace_list 查找 catalog 中的采购文件；看到目录结果后，"
        "在最终结论前输出一条普通说明，以“查找说明乙：”开头，包含实际文件名。"
        "最后只写一句以“最终结论：”开头的结论。无需改写或调用其他工具。",
        "ordered-default-turn", wait_until, require, terminal_timeout=180, on_progress=progress,
    )
    require(turn["state"] == "completed", "Default reading requires one completed new Turn")
    observed = runner.harness("getWorkspaceOrderReplay", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    }, timeout=125)
    runner.station_readback["orderedStationReplay"] = observed
    require(
        bool(observed) and all(row.get("sourceTurnId") == turn["turnId"]
            and row.get("sourceConversationId") == turn["conversationId"]
            and row.get("sourceTransport") == "station-sse"
            and row.get("sourceSequence") == row["sequence"] for row in observed),
        "Replay did not deliver events from the same Station Turn",
    )
    facts = ordered_facts(observed)
    calls = turn["readback"]["diagnostics"]["replay"]["toolCalls"]
    require(
        _has_file_bytes(turn, f"{_workspace_ref(root, runner.actor_ptid, device['device_id'])}/brief.md", source)
        and len(calls) == 2 and {c["toolName"] for c in calls} == {READ_TOOL, LIST_TOOL}
        and all(c["status"] == SUCCEEDED and c["executionOwner"] == DESKTOP_OWNER
                and c["targetDeviceId"] == device["device_id"] and c["sideEffectReceiptId"] for c in calls),
        "Expected exactly the two original settled read-only device calls",
    )
    listing, = [call for call in calls if call["toolName"] == LIST_TOOL]
    require(expected_file in str(_read_result(listing["result"])), "Search missed the fixture file")
    sequence = []
    for row in facts:
        if row["kind"] != "text":
            sequence.append((row["kind"], row["callId"]))
        else:
            sequence.extend(("text", marker) for _, marker in sorted(
                (row["text"].index(marker), marker) for marker in MARKERS if marker in row["text"]
            ))
    ids = {call["toolName"]: call["toolCallId"] for call in calls}
    require(sequence == [
        ("tool_call", ids[READ_TOOL]), ("tool_result", ids[READ_TOOL]), ("text", MARKERS[0]),
        ("tool_call", ids[LIST_TOOL]), ("tool_result", ids[LIST_TOOL]),
        ("text", MARKERS[1]), ("text", MARKERS[2]),
    ], "Station did not produce the required text between two tools")
    require(any(item in row.get("text", "") for row in facts)
            and any(expected_file in row.get("text", "") for row in facts),
            "The visible explanations do not use the actual tool outputs")
    terminal = wait_until(lambda: (
        reader if (reader := _reader(runner, turn["turnId"])) and reader["phase"] == "ready" else None
    ), "complete default ordered reader", timeout=30)
    _matches(terminal, facts, require)
    require(bool(streaming) and disconnected.get("disconnected"), "No real live transport was disconnected")
    _matches(streaming, facts, require, partial=True)
    require(bool(recovered), "No separate live recovered reading was witnessed after disconnection")
    _matches(recovered, facts, require, partial=True)
    require(terminal["attemptId"] and recovered["attemptId"] == terminal["attemptId"],
            "Transport recovery changed the execution attempt")
    runner.dom_evidence["defaultReadingTimepoints"] = {
        "live": streaming, "terminal": terminal, "replayed": recovered, "disconnect": disconnected,
    }
    runner.screenshots["default-reader-terminal"] = runner.driver.get_screenshot_as_png()
    require(not runner.driver.find_elements("css selector", "[data-pt-agent-ordered-reading-open]"),
            "The temporary reading comparison entry survived cutover")

    # Close the actual owned native window, release its lease, then reopen the
    # original Topic through the existing launch/selection owners.
    agent_id = runner.lifecycle_fixture_ids[-1]
    session = runner.tauri_driver
    pid = session.process_id
    windows = native_windows(runner, pid)
    require(len(windows) == 1, "No single owned native window to reopen")
    binding, actor = runner.runtime_binding, runner.client["id"]
    binding.native_adapter.close_window(windows[0])
    wait_until(lambda: not native_windows(runner, pid) and not binding.native_webdriver_listener_open(actor),
               "native window and actual listener to close", timeout=15)
    session.stop(preserve_state=True)
    runner.tauri_driver = runner.driver = None
    runner.start(require_initial_route=False, restore_session=False)
    if runner.runtime_snapshot().get("actorId") != runner.actor_ptid:
        runner.login()
    runner.navigate_and_configure()
    runner.select_agent_chat(agent_id)
    select_topic(runner, turn["conversationId"])
    reopened = wait_until(lambda: (
        reader if (reader := _reader(runner, turn["turnId"])) and reader["phase"] == "ready" else None
    ), "original Topic ordered reading after reopening", timeout=40)
    runner.dom_evidence["defaultReadingTimepoints"]["reopened"] = reopened
    _matches(reopened, facts, require)
    require(reopened == terminal, "Reopening changed the complete reading or attempt identity")
    runner.screenshots["default-reader-reopened"] = runner.driver.get_screenshot_as_png()
    message = (
        f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn["turnId"]}"]'
        '[data-pt-turn-tail="true"]'
    )
    runner.journey_evidence["transcriptPolicy"]["actions"] = prove_message_actions(
        runner, message, COMPOSER, wait_until, require,
    )
    runner.journey_evidence["transcriptPolicy"]["borders"] = prove_structural_borders(runner, require)
    _verify_reader_actions(runner, turn, facts, calls, wait_until, require)
    after = runner.harness("getWorkspaceOrderReplay", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    }, timeout=125)
    post = runner.harness("getFoundationTurnEvidence", {
        "conversationId": turn["conversationId"], "turnId": turn["turnId"],
    })
    fingerprint = lambda events: [(event["sequence"], event["payloadHash"]) for event in events]
    require(fingerprint(after) == fingerprint(observed)
            and post["diagnostics"]["replay"]["toolCalls"] == calls
            and runner.conversation_readback(turn["conversationId"]) == turn["history"],
            "Reading/recovery/reopening changed the event ledger, tool lineage or durable conversation")
    runner.journey_evidence["orderedReading"] = {
        "turnId": turn["turnId"], "facts": facts, "durableToolIds": list(ids.values()),
        "replayEqual": True, "toolLineageEqual": True, "historyEqual": True,
    }
    _verify_attempt_and_code(runner, root, wait_until, require)
    _verify_account_reading(runner, turn, wait_until, require)
    runner.journey_evidence["transcriptPolicy"]["chat"] = prove_saved_messages_scroll(
        runner, wait_until, require,
    )
    run_workspace_file_links(runner, wait_until, require)
    runner.assertions.extend([
        {"id": "U07-order", "status": "pass",
         "detail": "Default native live, terminal, transport-recovered and reopened reading match Station order."},
        {"id": "U07-cutover", "status": "pass",
         "detail": "No comparison entry; the default reader retains the explanation between real tools."},
        {"id": "U07-attempt-account-actions", "status": "pass",
         "detail": "Native account and retried attempt isolate reading; original code actions and feedback retain exact bytes and message IDs."},
        {"id": "U07-transcript-policy", "status": "pass",
         "detail": "Native Chat and Agent scrolling shows only during activity without width change; message actions retain hover/focus access and structural borders."},
    ])
