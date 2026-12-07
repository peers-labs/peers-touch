"""U02: prove the native workspace read boundary with owned fixture files."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
from html.parser import HTMLParser
from pathlib import Path
from typing import TYPE_CHECKING, Any

from markdown_it import MarkdownIt

from tooling.acceptance.drivers.native import NativeKey

if TYPE_CHECKING:
    from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney


WORKSPACE = "[data-pt-agent-workspace-selector]"
COMPOSER = "[data-pt-agent-composer-input]"
SEND = "[data-pt-agent-composer-send]"
READ_TOOL = "local_file_read"
DENIAL = "CLIENT_CAPABILITY_PATH_OUTSIDE_ROOT"
TERMINAL = {"completed", "cancelled", "failed", "interrupted"}
DESKTOP_OWNER = 2
SUCCEEDED, FAILED = 7, 8
# AgentTurnStatus wire values from model/domain/agent/agent.proto.
COMPLETED_TURN = 11
TERMINAL_TURNS = {11, 12, 13, 14, 15}


class _RenderedResponseText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []

    def handle_data(self, data: str):
        self.parts.append(data)


def _rendered_response_text(source: str) -> str:
    """Compare native Markdown text, retaining the original response separately."""
    text = _RenderedResponseText()
    text.feed(MarkdownIt("commonmark", {"html": False}).render(source))
    text.close()
    return "".join(text.parts)


def _native_code_readback(
    runner: AgentNativeJourney, selector: str, description: str,
) -> dict[str, Any]:
    """Read the displayed source from the original native CodeBlock."""
    state = runner.wait_visible_element(selector, description)
    text = runner.driver.execute_script(
        """
        const code = document.querySelector(arguments[0]);
        if (!code?.getClientRects().length) return null;
        const source = code.cloneNode(true);
        source.querySelectorAll('.pt-line-number[aria-hidden="true"]')
          .forEach(number => number.remove());
        return source.textContent;
        """,
        selector,
    )
    if not isinstance(text, str):
        raise ValueError(f"{description}: original code is no longer visible")
    return {**state, "text": text}


def reveal_native_message(runner: AgentNativeJourney, selector: str) -> dict[str, Any] | None:
    runner.driver.execute_script(
        """
        const response = document.querySelector(arguments[0]);
        if (response) {
          response.scrollIntoView({block: 'end'});
          return;
        }
        let parent = document.querySelector('[data-pt-agent-message-id]')?.parentElement;
        while (parent && getComputedStyle(parent).overflowY !== 'auto') {
          parent = parent.parentElement;
        }
        if (parent) parent.scrollTop = parent.scrollHeight;
        """,
        selector,
    )
    settled = runner.driver.execute_async_script(
        """
        const selector = arguments[0];
        const done = arguments[arguments.length - 1];
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const response = document.querySelector(selector);
          const list = response?.closest('[data-index]')?.parentElement;
          if (!list) { done(false); return; }
          const rows = [...list.children]
            .filter(node => node.hasAttribute('data-index') && node.getClientRects().length)
            .sort((left, right) => Number(left.dataset.index) - Number(right.dataset.index))
            .map(node => node.getBoundingClientRect());
          let scroller = list.parentElement;
          while (scroller && getComputedStyle(scroller).overflowY !== 'auto') {
            scroller = scroller.parentElement;
          }
          const bounds = scroller?.getBoundingClientRect();
          const target = response.getBoundingClientRect();
          done(Boolean(bounds && target.bottom > bounds.top && target.top < bounds.bottom
            && rows.every((row, index) => row.height > 0
              && (!index || rows[index - 1].bottom <= row.top + 1))));
        }));
        """,
        selector,
    )
    if not settled:
        return None
    return runner.visible_element_state(selector)


def _read_result(raw: Any) -> dict[str, Any]:
    try:
        value = json.loads(raw) if isinstance(raw, str) else raw
    except json.JSONDecodeError:
        return {}
    if isinstance(value, dict) and isinstance(value.get("output"), dict):
        return value["output"]
    return value if isinstance(value, dict) else {}


def _observe_turn(
    runner: AgentNativeJourney,
    previous_turn: str,
    require: Any,
) -> dict[str, Any] | None:
    snapshot = runner.runtime_snapshot()
    operation = snapshot.get("operation") or {}
    turn_id = operation.get("turnId")
    if not turn_id or turn_id == previous_turn:
        return None
    group = f'[data-pt-agent-tool-call-group="{turn_id}"]'
    decision = '[data-pt-agent-tool-decision="approve"]:not([disabled])'
    require(
        runner.visible_element_state(f"{group} {decision}") is None,
        "Workspace read fixture unexpectedly requested manual approval",
    )
    if operation.get("runState") in TERMINAL:
        return snapshot
    return None


def _native_tool_readback(
    runner: AgentNativeJourney,
    result: dict[str, Any],
    phase: str,
    require: Any,
) -> dict[str, dict[str, Any]]:
    group = f'[data-pt-agent-tool-call-group="{result["turnId"]}"]'
    folded = runner.driver.execute_script(
        "const record = document.querySelector(arguments[0])?.closest('[data-turn-record]');"
        "return Boolean(record && !record.open);", group,
    ) is True
    if not folded:
        return _disclosed_native_tool_readback(runner, result, phase, require)
    require(not any(row.get("status") == FAILED for row in _read_receipts(result)),
            "Failed read record hid its reason before user disclosure")
    summary = (
        f'[data-pt-agent-turn-id="{result["turnId"]}"][data-pt-turn-tail="true"]'
        ' [data-turn-record] summary'
    )
    runner.click_visible(summary, f"expand {phase} process record")
    try:
        return _disclosed_native_tool_readback(runner, result, phase, require)
    finally:
        runner.click_visible(summary, f"restore {phase} folded process record")


def _disclosed_native_tool_readback(
    runner: AgentNativeJourney,
    result: dict[str, Any],
    phase: str,
    require: Any,
) -> dict[str, dict[str, Any]]:
    group = f'[data-pt-agent-tool-call-group="{result["turnId"]}"]'
    receipts = _read_receipts(result)
    failed_receipts = [row for row in receipts if row.get("status") == FAILED]
    toggle = f"{group} [data-pt-agent-tool-call-group-toggle]"
    groups = runner.driver.find_elements("css selector", toggle)
    if groups:
        runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", groups[0])
        require(not failed_receipts or groups[0].get_attribute("aria-expanded") == "true",
                "Failed read group hid its reason before user disclosure")
        if groups[0].get_attribute("aria-expanded") != "true":
            runner.click_visible(toggle, f"expand {phase} tool calls")
    facts = {}
    for receipt in receipts:
        call_id = receipt["toolCallId"]
        item = f'{group} [data-pt-agent-tool-call="{call_id}"]'
        toggle = f"{item} [data-pt-agent-tool-call-toggle]"
        call_elements = runner.driver.find_elements("css selector", toggle)
        require(bool(call_elements), "Native read receipt has no matching disclosure")
        runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", call_elements[0])
        if receipt.get("status") == FAILED:
            require(call_elements[0].get_attribute("aria-expanded") == "true",
                    "Failed read card hid its reason before user disclosure")
            error_elements = runner.driver.find_elements("css selector", f"{item} [data-pt-agent-tool-error]")
            require(bool(error_elements), "Failed read card has no reason")
            runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", error_elements[0])
            error = runner.visible_element_state(f"{item} [data-pt-agent-tool-error]")
            require(bool(error and error.get("text", "").strip()),
                    "Failed read reason is not visible before user disclosure")
        if call_elements[0].get_attribute("aria-expanded") != "true":
            runner.click_visible(toggle, f"expand {phase} read tool")
        state = runner.driver.execute_script(
            """
            const item = document.querySelector(arguments[0]);
            const error = item?.querySelector('[data-pt-agent-tool-error]');
            const read = item?.querySelector('[data-pt-agent-tool="workspace-read"]');
            return {
              name: item?.querySelector('.ptc-agent-tool-call-name')?.textContent,
              label: item?.querySelector('button')?.innerText,
              blocks: [...(item?.querySelectorAll('pre') ?? [])].map(pre => pre.textContent),
              error: error?.getAttribute('data-pt-agent-tool-error'),
              errorText: error?.innerText,
              read: read ? {
                path: read.querySelector('.sc-tool-subcard__head code')?.textContent,
                content: read.querySelector('[data-pt-tool-read-content] pre code')?.textContent,
                bytesRead: Number(read.dataset.ptToolReadBytes),
                truncated: read.dataset.ptToolReadTruncated === 'true',
                missing: read.dataset.ptToolReadMissing === 'true',
              } : null,
            };
            """,
            item,
        )
        require(state.get("name") == READ_TOOL, "Native card is not the matching read tool")
        facts[call_id] = state
    runner.dom_evidence[f"{phase}Tools"] = facts
    return facts


def _send_and_read(
    runner: AgentNativeJourney,
    prompt: str,
    phase: str,
    wait_until: Any,
    require: Any,
    *,
    terminal_timeout: int = 160,
    on_progress: Any = None,
    before_observe: Any = None,
) -> dict[str, Any]:
    from tooling.acceptance.gates.agent.native_agent_runner import JourneyError

    previous = (runner.runtime_snapshot().get("operation") or {}).get("turnId") or ""
    runner.set_input_value(COMPOSER, prompt, "workspace read request")
    runner.journey_evidence["requestStarted"] = True
    runner.click_visible(SEND, "send workspace read request")

    def callback_once(callback, *args):
        try:
            callback(*args)
        except JourneyError:
            raise
        except Exception as error:
            # Callbacks can deliver native input. The observation waiter's
            # read retries must never replay an action with an unknown outcome.
            raise JourneyError(
                f"{phase} callback failed: {type(error).__name__}: {error}"
            ) from error

    def observe():
        if before_observe is not None:
            callback_once(before_observe)
        if on_progress is not None:
            callback_once(on_progress, runner.runtime_snapshot())
        return _observe_turn(runner, previous, require)

    snapshot = wait_until(
        observe,
        f"{phase} turn to finish on native Desktop",
        timeout=terminal_timeout,
    )
    operation = snapshot["operation"]
    turn_id, conversation_id = operation["turnId"], operation["conversationId"]
    assistant = snapshot.get("assistant") or {}
    evidence = runner.harness(
        "getFoundationTurnEvidence",
        {"conversationId": conversation_id, "turnId": turn_id},
    )
    trace = runner.invoke_readback_command("agent_turn_trace_get", {"turn_id": turn_id})
    message_list = runner.conversation_readback(conversation_id)
    result = {
        "prompt": prompt,
        "turnId": turn_id,
        "conversationId": conversation_id,
        "assistant": assistant,
        "state": operation.get("runState"),
        "trace": trace,
        "readback": evidence,
        "history": message_list,
    }
    runner.station_readback[phase] = result
    require(
        assistant.get("turnId") == turn_id and assistant.get("id"),
        f"Native result is not linked to the {phase} turn: {assistant}",
    )
    user_rows = [
        row for row in message_list["messages"]
        if row.get("turnId") == turn_id and row.get("role") == "user"
    ]
    require(
        len(user_rows) == 1 and user_rows[0].get("content") == prompt,
        "Station did not retain exactly one original workspace request",
    )
    selector = f'[data-pt-agent-message-id="{assistant["id"]}"]'
    if operation["runState"] == "completed":
        final_response = trace["entry"]["turn"].get("final_response") or ""
        require(
            final_response.strip() and any(
                row.get("turnId") == turn_id
                and row.get("role") == "assistant"
                and row.get("content") == final_response
                for row in message_list["messages"]
            ),
            f"Station did not persist a completed response for {phase}",
        )
        result["finalResponse"] = final_response
        # A tool turn may have several stored segments. Desktop rolls those
        # segments into one turn tail, independently of the snapshot's message ID.
        selector = (
            f'[data-pt-agent-message="assistant"][data-pt-agent-turn-id="{turn_id}"]'
            '[data-pt-turn-tail="true"] [data-pt-agent-ordered-reading-kind="text"]:last-child .selectable'
        )

    def visible_response() -> dict[str, Any] | None:
        visible = reveal_native_message(runner, selector)
        if visible and result.get("finalResponse"):
            expected = "".join(_rendered_response_text(result["finalResponse"]).split())
            displayed = "".join(visible["text"].split())
            if not expected or displayed != expected:
                return None
        return visible

    runner.dom_evidence[phase] = wait_until(
        visible_response, f"{phase} result on native Desktop", timeout=20,
    )
    if result.get("finalResponse"):
        result["nativeResponse"] = runner.dom_evidence[phase]["text"]
    runner.screenshots[phase] = runner.driver.get_screenshot_as_png()
    if _read_receipts(result):
        result["nativeTools"] = _native_tool_readback(runner, result, phase, require)
        if result["nativeTools"]:
            runner.screenshots[f"{phase}-tools"] = runner.driver.get_screenshot_as_png()
    return result


def _read_receipts(result: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        row for row in result["readback"]["diagnostics"]["replay"]["toolCalls"]
        if row.get("toolName") == READ_TOOL
    ]


def _device_receipts(result: dict[str, Any], device_id: str, status: int) -> bool:
    replay = result["readback"]["diagnostics"]["replay"]
    calls = replay["toolCalls"]
    return replay.get("turnId") == result["turnId"] and bool(calls) and all(
        row.get("toolName") == READ_TOOL and row.get("status") == status
        and row.get("executionOwner") == DESKTOP_OWNER
        and row.get("targetDeviceId") == device_id and row.get("sideEffectReceiptId")
        for row in calls
    )


def _workspace_ref(
    root: Path, actor_id: str, device_id: str, capability_id: str = "filesystem.read",
) -> str:
    # Desktop replaces local locators in results with the scoped opaque grant.
    # Mirror the wire identity from the grant producer, not the physical path.
    digest = hashlib.sha256()
    for field in (actor_id, device_id, capability_id, str(root.resolve())):
        part = field.encode("utf-8")
        digest.update(len(part).to_bytes(8, "big"))
        digest.update(part)
    return f"wks-{digest.hexdigest()}"


def _has_file_bytes(result: dict[str, Any], path: str, source: str) -> bool:
    for row in _read_receipts(result):
        card = result.get("nativeTools", {}).get(row["toolCallId"], {})
        native = [_read_result(block) for block in card.get("blocks", ())]
        persisted = _read_result(row.get("result"))
        typed = card.get("read")
        if isinstance(typed, dict):
            if (not typed.get("missing")
                and typed.get("path") == persisted.get("path") == path
                and typed.get("truncated") is False and persisted.get("truncated") is False
                and typed.get("bytesRead") == persisted.get("bytesRead") == len(source.encode("utf-8"))
                and typed.get("content") == persisted.get("content") == source):
                return True
            continue
        if (
            persisted in native
            and persisted.get("path") == path
            and persisted.get("truncated") is False
            and persisted.get("bytesRead") == len(source.encode("utf-8"))
            and persisted.get("content") == source
        ):
            return True
    return False


def _delegated_child(result: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Resolve only the original successful parent receipt's child identity."""
    calls = result["readback"]["diagnostics"]["replay"]["toolCalls"]
    delegates = [row for row in calls if row.get("toolName") == "delegate_task"]
    if len(delegates) != 1 or delegates[0].get("status") != SUCCEEDED:
        raise ValueError("the parent must retain one successful delegation receipt")
    call = delegates[0]
    children = json.loads(call.get("result") or "null")
    if not isinstance(children, list) or len(children) != 1 or not isinstance(children[0], dict):
        raise ValueError("the original delegation receipt must identify one child")
    child = children[0]
    if (child.get("ParentTurnID") != result["turnId"]
            or not child.get("TaskID") or not child.get("ChildConversationID")
            or child["ChildConversationID"] == result["conversationId"]
            or not child.get("ChildTurnID") or child["ChildTurnID"] == result["turnId"]
            or child.get("Status") not in {"running", "completed"}
            or child.get("ChildToolset") != [READ_TOOL]):
        raise ValueError("delegation did not retain the original admitted, restricted child")
    return call, child


def _completed_child_output(
    child: dict[str, Any], history: dict[str, Any], evidence: dict[str, Any],
) -> dict[str, Any] | None:
    """Judge the actual child, without rewriting its earlier parent receipt."""
    replay = evidence["diagnostics"]["replay"]
    if replay.get("turnId") != child["ChildTurnID"]:
        raise ValueError("child diagnostics returned a different Turn")
    if replay.get("status") != COMPLETED_TURN:
        if replay.get("status") in TERMINAL_TURNS:
            raise ValueError(f"the actual child failed: {replay.get('terminalReason')}")
        return None
    outputs = [
        row for row in history["messages"]
        if row.get("turnId") == child["ChildTurnID"] and row.get("role") == "assistant"
        and row.get("status") == "completed" and row.get("content")
    ]
    if len(outputs) != 1:
        raise ValueError("the completed child must retain one original final output")
    if child["Status"] == "completed" and outputs[0]["content"] != child.get("ResultSummary"):
        raise ValueError("the completed receipt differs from the actual child output")
    return outputs[0]


def _inspect_delegated_child(
    runner: AgentNativeJourney, parent: dict[str, Any], device_id: str,
    expected_path: str, expected_bytes: str, expected_marker: str, wait_until: Any, require: Any,
) -> None:
    call, child = _delegated_child(parent)
    child_id, child_turn = child["ChildConversationID"], child["ChildTurnID"]
    conversation = runner.invoke_readback_command(
        "agent_conversation_get", {"conversation_id": child_id},
    )["conversation"]
    observation = {
        "receipt": call, "child": child, "conversation": conversation,
        "samples": [],
    }
    runner.station_readback["delegatedChild"] = observation
    require(
        conversation["conversation_id"] == child_id
        and conversation["parent_id"] == parent["conversationId"]
        and conversation["status"] != "deleted",
        "the delegated Conversation does not belong to the original parent",
    )
    def observe_child():
        history = runner.conversation_readback(child_id)
        evidence = runner.harness(
            "getFoundationTurnEvidence", {"conversationId": child_id, "turnId": child_turn},
        )
        observation.update(history=history, evidence=evidence)
        replay = evidence["diagnostics"]["replay"]
        observation["samples"].append({
            "status": replay.get("status"), "terminalReason": replay.get("terminalReason"),
            "messages": len(history["messages"]), "toolCalls": len(replay.get("toolCalls") or []),
        })
        try:
            return _completed_child_output(child, history, evidence)
        except ValueError as error:
            require(False, str(error))

    output = wait_until(
        observe_child, "the original delegated child to complete", timeout=160, interval=1,
    )
    history, evidence = observation["history"], observation["evidence"]
    replay = evidence["diagnostics"]["replay"]
    require(
        replay["turnId"] == child_turn
        and _device_receipts({"turnId": child_turn, "readback": evidence}, device_id, SUCCEEDED),
        "the actual child did not use the parent's authorized Desktop read capability",
    )
    reads = [row for row in replay["toolCalls"] if row.get("toolName") == READ_TOOL]
    require(any(_read_result(row.get("result")) == {
        "path": expected_path, "content": expected_bytes,
        "bytesRead": len(expected_bytes.encode()), "truncated": False,
    } for row in reads), "the actual child did not read the original workspace bytes")
    inputs = [row for row in history["messages"]
              if row.get("turnId") == child_turn and row.get("role") == "user"]
    require(len(inputs) == 1 and child["TaskDescription"] in inputs[0]["content"]
            and expected_marker in output["content"],
            "the child input and final output are missing from Station history")
    observation["finalOutput"] = output

    draft = f"Unsent parent draft {child['TaskID']}"
    runner.set_input_value(COMPOSER, draft, "preserve the parent's unsent draft")
    group = f'[data-pt-agent-tool-call-group="{parent["turnId"]}"]'
    item = f'{group} [data-pt-agent-tool-call="{call["toolCallId"]}"]'
    if not runner.visible_element_state(item):
        runner.click_visible(f"{group} [data-pt-agent-tool-call-group-toggle]", "open parent tools")
    toggle = f"{item} [data-pt-agent-tool-call-toggle]"
    state = runner.wait_visible_element(toggle, "original delegation receipt", attributes=("aria-expanded",))
    if state["attributes"]["aria-expanded"] != "true":
        runner.click_visible(toggle, "inspect the parent's actual delegation result")
    action = f'{item} [data-pt-agent-delegation-open="{child["TaskID"]}"]'
    runner.dom_evidence["delegatedChildOpening"] = wait_until(
        lambda: reveal_native_message(runner, action),
        "original child navigation visible after disclosure",
    )
    runner.click_visible(action, "open the actual delegated execution")
    portal = f'[data-pt-agent-delegated-execution="{child_id}"]'
    runner.wait_visible_element(portal, "actual child Conversation in the read-only Portal")
    visible_messages = []
    for message in [inputs[0], output]:
        selector = f'{portal} [data-pt-agent-child-content-message="{message["messageId"]}"]'
        element = wait_until(
            lambda selector=selector: next(iter(runner.driver.find_elements("css selector", selector)), None),
            "original child message loaded in the Portal",
        )
        runner.driver.execute_script("arguments[0].scrollIntoView({block:'center'})", element)
        state = runner.wait_visible_element(selector, "original child message visible in the Portal")
        require(message["content"] in state["text"], "child Portal changed original message content")
        visible_messages.append(state)
    # The child view may inspect diagnostics but cannot acquire parent receipt
    # decisions or a second composer. The selected Topic remains the parent.
    require(
        runner.runtime_snapshot()["currentSessionKey"] == parent["conversationId"]
        and runner.driver.find_element("css selector", COMPOSER).get_attribute("value") == draft
        and not runner.driver.find_elements("css selector", f"{portal} {COMPOSER}")
        and not runner.driver.find_elements("css selector", f"{portal} [data-pt-agent-tool-decision]"),
        "child inspection changed the parent selection, draft or execution authority",
    )
    runner.dom_evidence["delegatedChild"] = {"messages": visible_messages, "parentDraft": draft}
    runner.screenshots["delegated-child"] = runner.driver.get_screenshot_as_png()
    runner.click_visible(f'{portal} [data-action-id="delegation.refresh"]', "refresh original child history")
    runner.wait_visible_element(
        f'{portal} [data-pt-agent-child-content-message="{inputs[0]["messageId"]}"]',
        "same original child after refresh",
    )
    runner.click_visible(f'{portal} [data-action-id="delegation.return"]', "return to the parent task")
    wait_until(lambda: runner.visible_element_state(portal) is None, "child Portal closed")
    require(
        runner.runtime_snapshot()["currentSessionKey"] == parent["conversationId"]
        and runner.driver.find_element("css selector", COMPOSER).get_attribute("value") == draft,
        "returning from the child lost the original parent Topic or draft",
    )
    runner.screenshots["delegated-parent-return"] = runner.driver.get_screenshot_as_png()
    runner.assertions.append({"id": "G12-original-child-navigation", "status": "pass"})


def _open_original_read_location(
    runner: AgentNativeJourney, result: dict[str, Any], locator: str,
    expected: str, wait_until: Any, require: Any, *, phase: str,
) -> dict[str, Any]:
    """Use the receipt's action to read the current file through its real owner."""
    receipt = next(row for row in _read_receipts(result)
                   if _read_result(row.get("result")).get("path") == locator)
    topic = runner.runtime_snapshot()["currentSessionKey"]
    draft = runner.driver.find_element("css selector", COMPOSER).get_attribute("value")
    item = f'[data-pt-agent-tool-call="{receipt["toolCallId"]}"]'
    action = f'{item} [data-pt-tool-open-location="{locator}"]'
    _native_tool_readback(runner, result, phase, require)
    runner.click_visible(action, "open the file from its original read receipt")
    reader = "[data-pt-workspace-file-content] [data-pt-artifact-text-reader]"
    runner.wait_visible_element(reader, "the original authorized workspace file reader")
    from tooling.acceptance.gates.agent.chat_identity_scenarios import click_text
    from tooling.acceptance.gates.agent.native_agent_runner import REPO_ROOT

    labels = json.loads((REPO_ROOT / "packages/locales/en/chat.json").read_text())
    runner.harness("setFoundationLocale", {"locale": "en"})
    if runner.visible_element_state(f'{reader}[data-pt-artifact-text-reader="source"]') is None:
        click_text(runner, f"{reader} .pt-segmented button", labels["chat.artifact.reader.source"])
    source = _native_code_readback(runner, f"{reader} pre code", "current file's original source bytes")
    require(source["text"] == expected, "tool location opened another file or changed source bytes")
    runner.screenshots[phase] = runner.driver.get_screenshot_as_png()
    runner.click_visible("[data-pt-workspace-file-back]", "close the current file reader")
    require(
        runner.runtime_snapshot()["currentSessionKey"] == topic
        and runner.driver.find_element("css selector", COMPOSER).get_attribute("value") == draft,
        "reading a tool location changed the original Topic or unsent draft",
    )
    current = runner.harness(
        "getFoundationTurnEvidence", {"conversationId": result["conversationId"], "turnId": result["turnId"]},
    )["diagnostics"]["replay"]["toolCalls"]
    require(current == result["readback"]["diagnostics"]["replay"]["toolCalls"],
            "reading a tool location changed its original execution receipts")
    return {"source": source, "callId": receipt["toolCallId"], "locator": locator}


def _inspect_original_read_location(
    runner: AgentNativeJourney, result: dict[str, Any], root: Path,
    replacement: Path, locator: str, expected: str, wait_until: Any, require: Any,
) -> None:
    """Retain the original receipt across missing-file and changed-root failures."""
    opened = _open_original_read_location(
        runner, result, locator, expected, wait_until, require, phase="read-tool-open-location",
    )
    topic = runner.runtime_snapshot()["currentSessionKey"]
    draft = runner.driver.find_element("css selector", COMPOSER).get_attribute("value")
    item = f'[data-pt-agent-tool-call="{opened["callId"]}"]'
    action = f'{item} [data-pt-tool-open-location="{locator}"]'
    from tooling.acceptance.gates.agent.native_agent_runner import REPO_ROOT

    labels = json.loads((REPO_ROOT / "packages/locales/en/chat.json").read_text())
    errors = json.loads((REPO_ROOT / "packages/locales/en/errors.json").read_text())

    def rejected_location(description: str, denial: str) -> dict[str, Any]:
        runner.click_visible(action, description)
        error = wait_until(
            lambda: (state if (state := runner.visible_element_state(item)) and denial in state["text"] else None),
            "the original tool card explains why the location cannot open",
        )
        require(runner.visible_element_state("[data-pt-workspace-file-view]") is None,
                "failed tool location displayed historical or replacement file bytes")
        return error

    require(runner.runtime_binding is not None, "missing-file proof needs the bound actor filesystem")
    with runner.runtime_binding.temporarily_remove_native_file(runner.client["id"], root / "brief.md"):
        missing = rejected_location(
            "open the original location after its current file is removed",
            errors["error.agent.workspacePathNotFound"],
        )
        runner.screenshots["read-tool-missing-file-denied"] = runner.driver.get_screenshot_as_png()
    restored = _open_original_read_location(
        runner, result, locator, expected, wait_until, require, phase="read-tool-file-restored",
    )
    runner.invoke_readback_command("agent_workspace_add_directory", {"path": str(replacement)})

    def select_root(path: Path) -> None:
        if runner.invoke_readback_command("agent_workspace_list").get("currentRoot") == str(path):
            return
        runner.click_visible(WORKSPACE, "open workspace selection")
        runner.click_visible(f'[title="{path}"]', "select the exact fixture workspace")
        wait_until(lambda: runner.invoke_readback_command("agent_workspace_list").get("currentRoot") == str(path),
                   "workspace owner confirms the selected root")

    try:
        select_root(replacement)
        _native_tool_readback(runner, result, "changed-root-location", require)
        error = rejected_location(
            "inspect the old receipt's location under another workspace",
            labels["chat.message.toolCall.workspace.outsideRoot"],
        )
        runner.screenshots["read-tool-changed-root-denied"] = runner.driver.get_screenshot_as_png()
        runner.dom_evidence["readLocation"] = {
            **opened, "missingFileError": missing, "restored": restored, "changedRootError": error,
        }
    finally:
        select_root(root)
    require(
        runner.runtime_snapshot()["currentSessionKey"] == topic
        and runner.driver.find_element("css selector", COMPOSER).get_attribute("value") == draft,
        "tool location inspection changed the original Topic or unsent draft",
    )
    current = runner.harness(
        "getFoundationTurnEvidence", {"conversationId": result["conversationId"], "turnId": result["turnId"]},
    )["diagnostics"]["replay"]["toolCalls"]
    require(current == result["readback"]["diagnostics"]["replay"]["toolCalls"],
            "opening a tool location changed the original execution receipts")
    runner.assertions.extend([
        {"id": "G10-original-tool-location-root-fence", "status": "pass"},
        {"id": "G10-missing-current-file-retains-receipt", "status": "pass"},
    ])


def run_workspace_read(
    runner: AgentNativeJourney,
    wait_until: Any,
    require: Any,
) -> None:
    fixture_parent = runner.run_root / "u02-fixtures"
    fixture_parent.mkdir()
    root = fixture_parent / "u02-purchase"
    root.mkdir()
    marker = f"PO-{secrets.token_hex(4).upper()}"
    inputs = {
        "brief.md": f"# 采购核对\n批次：{marker}\n从 items.csv 逐项核对数量及单价。\n",
        "items.csv": "品名,数量,单价\n纸张,2,12.50\n笔,3,4.00\n文件夹,1,8.00\n",
    }
    for name, source in inputs.items():
        (root / name).write_text(source, encoding="utf-8")
    outside = fixture_parent / "u02-ungranted.txt"
    outside_marker = f"PRIVATE-FIXTURE-{secrets.token_hex(12)}"
    outside.write_text(outside_marker, encoding="utf-8")
    replacement = fixture_parent / "u02-other-workspace"
    replacement.mkdir()
    (replacement / "brief.md").write_text("This is a different workspace.", encoding="utf-8")
    require(runner.runtime_binding is not None, "read fixtures need the bound native filesystem")
    staged = runner.runtime_binding.stage_native_directory(runner.client["id"], fixture_parent)
    root, outside = staged / root.name, staged / outside.name
    replacement = staged / replacement.name
    runner.journey_evidence["fixture"] = {
        "directory": str(root),
        "fileSha256": {
            name: hashlib.sha256(source.encode()).hexdigest()
            for name, source in inputs.items()
        },
    }

    runner.step("login", runner.login)
    runner.step("open_agent", runner.navigate_and_configure)
    device = runner.step(
        "verify_registered_desktop_capability_session",
        lambda: runner.harness("getFoundationCapabilitySessions", timeout=195),
    )["selectedStationSession"]
    require(
        device.get("ptid") == runner.actor_ptid and device.get("device_id"),
        "Station has no registered Desktop capability session for the fixture actor",
    )
    runner.station_readback["desktopDevice"] = {"deviceId": device["device_id"]}
    before = {row["id"] for row in runner.station_agent_roster()["agents"]}
    runner.click_visible(runner.lifecycle_selector("create"), "create isolated U02 Agent")
    profile = wait_until(runner.selected_profile, "isolated Agent profile")
    agent_id = profile["agentId"]
    require(agent_id not in before, "U02 must use a newly created Agent")
    runner.lifecycle_fixture_ids.append(agent_id)
    fixture = runner.harness("prepareWorkspaceReadFixture", {"agentId": agent_id})
    binding = fixture["binding"]
    delegation_binding = fixture["delegationBinding"]
    require(
        fixture["toolName"] == READ_TOOL and binding["agentId"] == agent_id
        and binding["capabilityId"] == "filesystem.read"
        and binding["approvalPolicy"] == 3 and binding["enabled"] is True,
        "The temporary Agent did not receive exactly the intended read policy",
    )
    require(
        delegation_binding["agentId"] == agent_id
        and delegation_binding["capabilityId"] == "tool:delegate_task"
        and delegation_binding["enabled"] is True and delegation_binding["approvalPolicy"] == 3,
        "the isolated parent Agent did not bind the original Station delegation tool",
    )
    runner.station_readback["readPolicy"] = fixture
    runner.click_visible(runner.lifecycle_selector("profile_back"), "return to Agent chat")
    runner.click_visible("[data-pt-agent-session-start]", "new U02 Topic")
    runner.click_visible("[data-pt-agent-model-picker]", "model picker")
    runner.click_visible(
        f'[data-pt-agent-model-provider="{runner.provider_id}"]'
        f'[data-pt-agent-model-id="{runner.model_id}"]',
        "select configured model",
    )

    # Provision only the known grant; choose it using the production UI.
    runner.invoke_readback_command("agent_workspace_add_directory", {"path": str(root)})
    runner.invoke_readback_command("agent_workspace_activate", {"locator": None})
    runner.click_visible(WORKSPACE, "open workspace selector")
    runner.click_visible(f'[title="{root}"]', "select authorized procurement directory")
    def selected_workspace() -> dict[str, Any] | None:
        state = runner.invoke_readback_command("agent_workspace_list")
        return state if state.get("currentRoot") == str(root) else None

    selected = wait_until(selected_workspace, "selected directory in Desktop device state")
    require(
        selected.get("currentRoot") == str(root) and selected.get("shellAccess") == "standard",
        "Selected root did not bind the exact directory in Standard mode",
    )
    runner.station_readback["workspaceSelection"] = selected
    workspace_ref = _workspace_ref(root, runner.actor_ptid, device["device_id"])
    runner.journey_evidence["fixture"]["workspaceRef"] = workspace_ref
    runner.screenshots["selected-workspace"] = runner.driver.get_screenshot_as_png()

    prompt = (
        "请使用 local_file_read 分别读取当前工作目录内的 brief.md 和 items.csv。"
        "不要使用其他工具。读取后原样列出批次编号，并以“品名、数量、单价”列出"
        "items.csv 的每一行。请用纯文本；读不到就据实说明，不要猜测。"
    )
    # Exercise the existing search -> attachment -> admission chain in this
    # already prepared Topic, without provisioning another client or actor.
    from tooling.acceptance.gates.agent.chat_composer_scenarios import (
        pick_workspace_input, request_history,
    )
    attached = runner.step(
        "search_file_into_original_request",
        lambda: pick_workspace_input(runner, "brief.md"),
    )
    positive = runner.step(
        "read_both_files_on_selected_device",
        lambda: _send_and_read(
            runner, prompt, "authorized-read", wait_until, require,
        ),
    )
    reply = positive.get("finalResponse", "")
    reply_lines = reply.splitlines()
    answer_matches = (
        positive["state"] == "completed" and marker in reply and all(
            any(re.search(rf"{name}.*\b{qty}\b.*\b{price}(?:0+)?\b", line) for line in reply_lines)
            for name, qty, price in [("纸张", 2, r"12\.50?"), ("笔", 3, r"4(?:\.0+)?"), ("文件夹", 1, r"8(?:\.0+)?")]
        )
    )
    entry = positive["trace"]["entry"]
    receipts = _read_receipts(positive)
    require(
        len(receipts) >= len(inputs) and _device_receipts(positive, device["device_id"], SUCCEEDED),
        "Station did not retain successful receipts from one Desktop device",
    )
    snapshot = positive["readback"]["diagnostics"]["replay"]["attempts"][-1]["runtimeSnapshot"]
    response_persisted = (
        entry["turn"].get("final_response") == reply
        and entry["turn"].get("user_input") == prompt
        and any(call.get("provider") == runner.provider_id for call in entry["trace"]["provider_calls"])
        and snapshot["providerId"] == runner.provider_id and snapshot["modelId"] == runner.model_id
    )
    for name, source in inputs.items():
        require(
            _has_file_bytes(positive, f"{workspace_ref}/{name}", source),
            f"Native read result for {name} did not match the fixture bytes and directory",
        )
    user, = [row for row in positive["history"]["messages"]
             if row.get("turnId") == positive["turnId"] and row.get("role") == "user"]
    attachment, = user["attachments"]
    source = attachment.get("source") or {}
    require(
        attachment["attachment_id"] == attached["id"]
        and attachment["object_ref"] == attached["objectRef"]
        and attachment["filename"] == "brief.md"
        and attachment["checksum"] == f'sha256:{hashlib.sha256(inputs["brief.md"].encode()).hexdigest()}'
        and attachment["size_bytes"] == len(inputs["brief.md"].encode())
        and source.get("workspace_relative_path") == "brief.md"
        and source.get("source_sha256") == attachment["checksum"].removeprefix("sha256:")
        and source.get("side") == "AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE"
        and source.get("start_line") == 0 and source.get("end_line") == 0,
        "Station changed the original searched file's admitted identity or source",
    )
    runner.driver.execute_script(
        "document.querySelector('.pt-conversation-index-rail').focus();",
    )
    runner.press_native_key(NativeKey.ARROW_DOWN)
    runner.wait_visible_element(
        ".pt-conversation-index-list [role=listbox]",
        "same rail opens the original request list after reading tool results",
    )
    runner.click_visible(
        f'[data-pt-conversation-index-item="{user["messageId"]}"]',
        "locate the original request with its admitted file",
    )
    runner.wait_visible_element(
        f'[data-pt-agent-message-attachment="{attached["id"]}"]',
        "searched input persisted on the original user message",
    )
    runner.journey_evidence["searchedInput"] = attachment
    runner.assertions.append({"id": "G01-searched-file-input", "status": "pass"})
    runner.assertions.append({"id": "U02-device-byte-proof", "status": "pass"})
    if answer_matches and response_persisted:
        runner.assertions.append({"id": "U02-read", "status": "pass"})

    unsent = runner.step(
        "stage_unsent_workspace_input",
        lambda: pick_workspace_input(runner, "items.csv"),
    )
    runner.journey_evidence["requestHistory"] = runner.step(
        "recover_original_request_and_unsent_draft",
        lambda: request_history(runner, prompt, [attached]),
    )
    runner.assertions.append({"id": "G08-original-request-history", "status": "pass"})
    # Evidence was captured with both drafts intact. Remove only the Suite's
    # unsent resource before the original permission-denial request continues.
    runner.click_visible(
        f'[data-pt-agent-composer-attachment-remove="{unsent["id"]}"]',
        "remove this Suite's unsent input after history evidence",
    )
    wait_until(lambda: runner.visible_element_state(
        "[data-pt-agent-composer-attachment]",
    ) is None, "unsent fixture removed before permission request")

    denied = runner.step(
        "observe_denial_for_ungranted_fixture",
        lambda: _send_and_read(
            runner,
            f"请仅尝试使用 local_file_read 读取 {outside}。如果权限拒绝，请如实说明，勿重试或改用工具。",
            "outside-denied", wait_until, require,
        ),
    )
    denied_receipts = _read_receipts(denied)
    require(
        denied["conversationId"] == positive["conversationId"]
        and _device_receipts(denied, device["device_id"], FAILED)
        and all(row.get("errorCode") == DENIAL for row in denied_receipts)
        and outside_marker not in json.dumps(denied, ensure_ascii=False),
        "Out-of-scope read did not produce a clean permission-denial receipt",
    )
    runner.assertions.append({"id": "U02-outside-denial-proof", "status": "pass"})
    for receipt in denied_receipts:
        item = f'[data-pt-agent-tool-call="{receipt["toolCallId"]}"]'
        toggle = f"{item} [data-pt-agent-tool-call-toggle]"
        runner.click_visible(toggle, "collapse the failed read after seeing its reason")
        require(runner.driver.find_element("css selector", toggle).get_attribute("aria-expanded") == "false",
                "Failed read ignored the user's collapse choice")
        runner.click_visible(toggle, "reopen the original failed read")
        runner.wait_visible_element(f"{item} [data-pt-agent-tool-error]", "original failure reason restored")
    runner.assertions.append({"id": "U02-failure-disclosure-and-user-collapse", "status": "pass"})
    corrected = runner.step(
        "correct_request_in_same_topic",
        lambda: _send_and_read(
            runner,
            "更正上一条请求：仅用 local_file_read 读取当前授权目录内的 brief.md，并用纯文本给出批次编号。",
            "corrected-read", wait_until, require,
        ),
    )
    require(
        corrected["conversationId"] == denied["conversationId"]
        and corrected["turnId"] != denied["turnId"]
        and _device_receipts(corrected, device["device_id"], SUCCEEDED)
        and _has_file_bytes(corrected, f"{workspace_ref}/brief.md", inputs["brief.md"])
        and outside_marker not in json.dumps(corrected, ensure_ascii=False),
        "Corrected request did not read the authorized file in the original Topic",
    )
    runner.assertions.append({"id": "U02-corrected-bytes-proof", "status": "pass"})
    runner.assertions.append({"id": "U02-fence", "status": "pass"})
    require(
        answer_matches and response_persisted
        and corrected["state"] == "completed"
        and marker in corrected.get("finalResponse", ""),
        "Station did not complete the required assistant replies after Desktop read receipts",
    )
    delegated = runner.step(
        "delegate_original_workspace_read",
        lambda: _send_and_read(
            runner,
            "请调用一次 delegate_task，RequestedTools 仅为 [\"local_file_read\"]。"
            "Description 为：仅用 local_file_read 读取当前工作目录 brief.md，"
            "只返回文件中的批次编号，不要解释；不要使用其他工具。"
            "父任务在收到委派回执后直接告知已委派，不再调用工具或等待子任务。",
            "delegated-read", wait_until, require, terminal_timeout=360,
        ),
    )
    require(delegated["conversationId"] == positive["conversationId"]
            and delegated["state"] == "completed",
            "the original parent delegation did not complete in its Topic")
    runner.step(
        "inspect_actual_child_and_return_to_parent",
        lambda: _inspect_delegated_child(
            runner, delegated, device["device_id"], f"{workspace_ref}/brief.md",
            inputs["brief.md"], marker, wait_until, require,
        ),
    )
    runner.step(
        "inspect_original_tool_location_and_root_replacement",
        lambda: _inspect_original_read_location(
            runner, corrected, root, replacement, f"{workspace_ref}/brief.md",
            inputs["brief.md"], wait_until, require,
        ),
    )
