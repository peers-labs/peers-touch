"""Native composer resources, verified against committed Station history."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from selenium.webdriver.common.by import By

from tooling.acceptance.drivers.native import NativeKey, NativeModifier
from tooling.acceptance.drivers.native.element_click import NativeElementClick
from tooling.acceptance.gates.agent.chat_model_scenarios import select_model
from tooling.acceptance.gates.agent.native_agent_runner import (
    AgentNativeJourney, require, wait_until,
)
from tooling.acceptance.gates.chat.native_file_picker import select_native_file


COMPOSER = "[data-pt-agent-composer-input]"


def _composer_resources(runner: AgentNativeJourney) -> list[dict[str, str]]:
    return runner.driver.execute_script(
        """
        return [...document.querySelectorAll('[data-pt-agent-composer-attachment]')]
          .filter(item => item.getClientRects().length)
          .map(item => ({
            id: item.dataset.ptAgentComposerAttachment,
            objectRef: item.dataset.ptAgentComposerAttachmentObjectRef || '',
            status: item.dataset.ptAgentComposerAttachmentStatus,
            text: item.innerText,
            source: item.querySelector('[title]')?.title || '',
          }));
        """
    )


def _new_uploaded_resource(
    runner: AgentNativeJourney, previous: set[str], description: str,
) -> dict[str, str]:
    def uploaded() -> dict[str, str] | None:
        rows = [row for row in _composer_resources(runner) if row["id"] not in previous]
        require(len(rows) <= 1, f"{description} staged multiple resources")
        if not rows:
            return None
        row = rows[0]
        require(row["status"] not in {"failed", "rejected"},
                f"{description} upload failed: {row['text']}")
        return row if row["status"] == "ready" and row["objectRef"] else None

    return wait_until(uploaded, description)


def drop_native_file(
    runner: AgentNativeJourney, source: Path, *,
    screenshot: str = "native-drop-uploaded",
) -> dict[str, Any]:
    """Drop the original file through the bound OS adapter and actual window."""
    require(runner.runtime_binding is not None and runner.tauri_driver is not None,
            "native attachment input needs the bound Desktop runtime")
    adapter = runner.runtime_binding.native_adapter
    process_id = runner.tauri_driver.process_id
    require(process_id is not None, "native attachment input needs the actual Desktop PID")
    content = source.read_bytes()
    staged = runner.runtime_binding.stage_native_file(runner.client["id"], source)
    digest = hashlib.sha256(content).hexdigest()
    require(runner.runtime_binding.native_file_sha256(runner.client["id"], staged) == digest,
            "native drop staged bytes differ from the original file")
    previous = {row["id"] for row in _composer_resources(runner)}
    composer = runner.driver.find_element(By.CSS_SELECTOR, COMPOSER)
    point = NativeElementClick(adapter, lambda: process_id).target_point(
        runner.driver, composer.id,
    )
    adapter.drop_files_to_process(process_id, (str(staged),), point)
    dropped = _new_uploaded_resource(runner, previous, "native file drop uploaded")
    require(source.name in dropped["text"], "native drop lost its original filename")
    runner.screenshots[screenshot] = runner.driver.get_screenshot_as_png()
    return {"dropped": dropped, "dropSha256": digest, "dropByteSize": len(content)}


def _native_attachment_inputs(
    runner: AgentNativeJourney, root: Path,
) -> dict[str, Any]:
    require(runner.runtime_binding is not None and runner.tauri_driver is not None,
            "native attachment input needs the bound Desktop runtime")
    adapter = runner.runtime_binding.native_adapter
    screenshot = root / "clipboard.png"
    adapter.capture_screenshot(screenshot)
    previous = {row["id"] for row in _composer_resources(runner)}
    clipboard_written = False
    try:
        adapter.write_clipboard_content(screenshot.read_bytes(), mime_type="image/png")
        clipboard_written = True
        runner.driver.execute_script(
            """
            const selector = arguments[0];
            const events = [];
            const metadata = file => ({type: file.type, size: file.size});
            const keydown = event => {
              if (event.code !== 'KeyV') return;
              events.push({
                kind: 'keydown', trusted: event.isTrusted,
                control: event.ctrlKey, meta: event.metaKey,
                targetMatches: event.target.matches(selector),
                focused: document.activeElement === event.target,
              });
            };
            const paste = event => {
              const data = event.clipboardData;
              events.push({
                kind: 'paste', trusted: event.isTrusted,
                targetMatches: event.target.matches(selector),
                types: [...(data?.types || [])],
                files: [...(data?.files || [])].map(metadata),
                items: [...(data?.items || [])].map(item => ({
                  kind: item.kind, type: item.type,
                  file: item.kind === 'file' ? metadata(item.getAsFile() || {}) : null,
                })),
              });
            };
            document.addEventListener('keydown', keydown, true);
            document.addEventListener('paste', paste, true);
            window.__ptNativePasteObservation = () => {
              document.removeEventListener('keydown', keydown, true);
              document.removeEventListener('paste', paste, true);
              delete window.__ptNativePasteObservation;
              return {events, focused: document.activeElement?.matches(selector) === true};
            };
            """,
            COMPOSER,
        )
        runner.press_native_key(
            NativeKey.V, selector=COMPOSER, modifiers=(NativeModifier.PRIMARY,),
        )
        pasted = _new_uploaded_resource(runner, previous, "native PNG paste uploaded")
    finally:
        if clipboard_written:
            try:
                runner.dom_evidence["native-paste-input"] = runner.driver.execute_script(
                    "return window.__ptNativePasteObservation?.() || {events: []};",
                )
            except Exception as error:
                runner.dom_evidence["native-paste-input"] = {
                    "captureError": type(error).__name__,
                }
            finally:
                adapter.write_clipboard(b"")
    runner.screenshots["native-paste-uploaded"] = runner.driver.get_screenshot_as_png()
    # This Suite's Direct model is text-only. Removal is an explicit user action.
    runner.click_visible(
        f'[data-pt-agent-composer-attachment-remove="{pasted["id"]}"]',
        "remove pasted screenshot before text-only send",
    )
    wait_until(
        lambda: runner.visible_element_state(
            f'[data-pt-agent-composer-attachment="{pasted["id"]}"]',
        ) is None, "pasted screenshot removed",
    )
    source = root / "native-drop.txt"
    content = f"Native drop original bytes {runner.runtime_manifest['runId']}\n".encode()
    source.write_bytes(content)
    return {"pasted": pasted, **drop_native_file(runner, source)}


def _committed_attachment(
    readback: dict[str, Any], attachment_id: str,
) -> dict[str, Any]:
    messages = readback.get("messages")
    require(isinstance(messages, list), "Station readback has no message collection")
    matches = [
        attachment for message in messages if isinstance(message, dict)
        for attachment in (message.get("attachments") or [])
        if isinstance(attachment, dict) and attachment.get("attachment_id") == attachment_id
    ]
    require(len(matches) == 1, "Station did not persist exactly one original attachment")
    return matches[0]


def pick_workspace_input(
    runner: AgentNativeJourney, path: str,
) -> dict[str, str]:
    """Select the original search result, then observe its uploaded chip."""
    previous = {row["id"] for row in _composer_resources(runner)}
    runner.click_visible("[data-pt-composer-add-toggle]", "open composer resources")
    runner.click_visible('[data-pt-composer-add="file-search"]', "search workspace input")
    runner.set_input_value(
        '[data-pt-composer-add-menu="files"] input', path, "workspace file query",
    )
    runner.click_visible(
        f'[data-pt-composer-add-file="{path}"]', "attach the matching workspace file",
    )

    def uploaded() -> dict[str, str] | None:
        rows = [row for row in _composer_resources(runner) if row["id"] not in previous]
        require(len(rows) <= 1, "one search action staged multiple workspace inputs")
        if not rows:
            return None
        row = rows[0]
        require(row["status"] not in {"failed", "rejected"},
                f"workspace input upload failed: {row['text']}")
        return row if row["status"] == "ready" and row["objectRef"] and row["source"] == path else None

    selected = wait_until(uploaded, "searched file ready with its original path")
    runner.screenshots[f"workspace-input-{path.replace('/', '-')}"] = runner.driver.get_screenshot_as_png()
    return selected


def request_history(
    runner: AgentNativeJourney, text: str, resources: list[dict[str, str]],
) -> dict[str, Any]:
    """Recover an admitted request and return to the untouched unsent draft."""
    topic = runner.runtime_snapshot()["currentSessionKey"]
    draft = f"Unsent request {runner.runtime_manifest['runId']}"
    runner.set_input_value(COMPOSER, draft, "unsent history draft")
    draft_resources = _composer_resources(runner)
    require(all(row["status"] == "ready" for row in draft_resources),
            "history started before draft resources finished uploading")

    def matches(value: str, expected: list[dict[str, str]]) -> dict[str, Any] | None:
        input_value = runner.driver.find_element(By.CSS_SELECTOR, COMPOSER).get_attribute("value")
        rows = _composer_resources(runner)
        identity = lambda items: sorted(
            (row["id"], row["objectRef"], row["source"], row["status"]) for row in items
        )
        require(runner.runtime_snapshot()["currentSessionKey"] == topic,
                "request history switched away from its original Topic")
        if input_value == value and identity(rows) == identity(expected):
            return {"text": input_value, "resources": rows, "topic": topic}
        return None

    runner.press_native_key(NativeKey.HOME, selector=COMPOSER)
    runner.press_native_key(NativeKey.ARROW_UP)
    recovered = wait_until(lambda: matches(text, resources), "original request text and resource identities")
    runner.screenshots["request-history-recovered"] = runner.driver.get_screenshot_as_png()
    runner.press_native_key(NativeKey.END, selector=COMPOSER)
    runner.press_native_key(NativeKey.ARROW_DOWN)
    restored = wait_until(lambda: matches(draft, draft_resources), "unsent text and resources restored")
    runner.screenshots["request-history-unsent"] = runner.driver.get_screenshot_as_png()
    return {
        "uiAction": "recover the last admitted request, then return to the unsent draft",
        "receiverAssertion": "original text and file identities restore in the same Topic",
        "recovered": recovered, "restored": restored,
        "operationIds": ["composer.request-history"],
    }


def _persisted_conversation_id(runner: AgentNativeJourney) -> str:
    def promoted_or_failed() -> str | None:
        snapshot = runner.runtime_snapshot()
        key = str(snapshot.get("currentSessionKey") or "")
        if key and not key.startswith("draft:"):
            return key
        operation = snapshot.get("operation")
        assistant = snapshot.get("assistant")
        operation_failed = (
            isinstance(operation, dict)
            and operation.get("runState") in {"failed", "cancelled"}
        )
        assistant_failed = (
            isinstance(assistant, dict)
            and bool(assistant.get("error"))
        )
        require(
            not operation_failed and not assistant_failed,
            "attachment Turn failed before Topic promotion: "
            + json.dumps(
                {
                    "currentSessionKey": key,
                    "operation": operation,
                    "assistant": assistant,
                },
                sort_keys=True,
            ),
        )
        return None

    return wait_until(
        promoted_or_failed,
        "new attachment Topic promotion",
    )


def slash(runner: AgentNativeJourney) -> dict[str, Any]:
    runner.set_input_value("[data-pt-agent-composer-input]", "Preserve ", "slash draft")
    runner.click_visible(
        "[data-pt-agent-composer-slash]", "open Commands and Skills",
    )
    runner.wait_visible_element(
        "[data-pt-agent-command-palette]",
        "Commands and Skills palette",
    )
    value = runner.driver.find_element(
        By.CSS_SELECTOR,
        "[data-pt-agent-composer-input]",
    ).get_attribute("value")
    require(value == "Preserve ", "command palette replaced the composer draft")
    runner.click_visible(
        '[data-command-id="help"]',
        "open local command help",
    )
    wait_until(
        lambda: (
            state := runner.visible_element_state(
                "[data-pt-agent-command-palette]",
                attributes=("data-command-palette-view",),
            )
        ) is not None and state["attributes"].get("data-command-palette-view") == "help",
        "local help projection",
    )
    runner.press_native_key(NativeKey.ESCAPE)
    wait_until(
        lambda: runner.visible_element_state(
            "[data-pt-agent-command-palette]",
        ) is None,
        "command palette closed",
    )
    runner.set_input_value("[data-pt-agent-composer-input]", "", "clear slash draft")
    return {
        "uiAction": "open Commands and Skills and inspect local /help",
        "receiverAssertion": "palette preserves the draft and exposes Desktop-owned help",
        "value": value, "operationIds": ["composer.slash"],
    }


def attachments(
    runner: AgentNativeJourney, agent_id: str, fixture: dict[str, str],
) -> dict[str, Any]:
    runner.select_agent_chat(agent_id)
    runner.click_visible("[data-pt-agent-session-start]", "new attachment Topic")
    select_model(runner, fixture)
    root = runner.run_root / "composer-fixtures"
    root.mkdir(parents=True, exist_ok=True)
    brief, discard = root / "brief.pdf", root / "discard.pdf"
    for path, marker in (
        (brief, f"Acceptance brief {runner.runtime_manifest['runId']}"),
        (discard, "This resource must be removed before send."),
    ):
        path.write_bytes(
            (
                "%PDF-1.4\n"
                "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
                "2 0 obj\n<< /Type /Pages /Count 0 >>\nendobj\n"
                f"% {marker}\n"
                "trailer\n<< /Root 1 0 R >>\n%%EOF\n"
            ).encode("ascii")
        )
    require(runner.runtime_binding is not None, "attachment needs isolated Native runtime")
    for path in (brief, discard):
        select_native_file(
            actor=runner.client["id"],
            client=runner.tauri_driver,
            sessions=runner.runtime_sessions,
            runtime_binding=runner.runtime_binding,
            source_path=path,
            trigger_selector="[data-pt-agent-composer-attachment-choose]",
        )
    staged = wait_until(
        lambda: runner.driver.execute_script(
            """
            const files = [...document.querySelectorAll(
              '[data-pt-agent-composer-attachment]')];
            return files.length === 2 && files.every(
              file => file.dataset.ptAgentComposerAttachmentStatus === 'ready')
              ? files.map(file => ({
                  id: file.dataset.ptAgentComposerAttachment,
                  objectRef: file.dataset.ptAgentComposerAttachmentObjectRef,
                  text: file.innerText,
                })) : null;
            """
        ), "both attachments uploaded and ready",
    )
    removed = next(row for row in staged if "discard.pdf" in row["text"])
    retained = next(row for row in staged if "brief.pdf" in row["text"])
    runner.click_visible(
        f'[data-pt-agent-composer-attachment-remove="{removed["id"]}"]',
        "remove discarded attachment",
    )
    wait_until(
        lambda: runner.visible_element_state(
            f'[data-pt-agent-composer-attachment="{removed["id"]}"]',
        ) is None, "discarded resource removed from composer",
    )
    native = _native_attachment_inputs(runner, root)
    composer = runner.driver.find_element(By.CSS_SELECTOR, "[data-pt-agent-composer-input]")
    composer.send_keys("Read the attached brief.")
    runner.press_native_key(
        NativeKey.ENTER,
        selector="[data-pt-agent-composer-input]",
    )
    conversation_id = _persisted_conversation_id(runner)
    runner.wait_visible_element(
        f'[data-pt-agent-message-attachment="{retained["id"]}"]',
        "committed attachment visible on user message",
    )
    readback = wait_until(
        lambda: (
            value if retained["id"] in json.dumps(
                value := runner.conversation_readback(conversation_id)
            ) else None
        ), "Station history persisted retained attachment",
    )
    require(removed["id"] not in json.dumps(readback),
            "removed attachment entered committed message history")
    require(retained["objectRef"] in json.dumps(readback),
            "Station message omitted uploaded object identity")
    dropped = native["dropped"]
    runner.wait_visible_element(
        f'[data-pt-agent-message-attachment="{dropped["id"]}"]',
        "native dropped file visible on committed user message",
    )
    readback = wait_until(
        lambda: (
            value if dropped["id"] in json.dumps(
                value := runner.conversation_readback(conversation_id)
            ) else None
        ), "Station persisted native dropped attachment",
    )
    committed = _committed_attachment(readback, dropped["id"])
    require(committed.get("object_ref") == dropped["objectRef"],
            "native drop changed its uploaded object identity")
    require(committed.get("checksum") == f'sha256:{native["dropSha256"]}',
            "Station native drop checksum differs from original bytes")
    require(int(committed.get("size_bytes") or 0) == native["dropByteSize"],
            "Station native drop byte size differs from original bytes")
    require(native["pasted"]["id"] not in json.dumps(readback),
            "explicitly removed pasted image entered committed history")
    require(runner.visible_element_state("[data-pt-agent-composer-attachment]") is None,
            "successful send left staged resources in composer")
    return {
        "uiAction": "choose files, paste PNG, remove it, drop text and send retained resources",
        "receiverAssertion": "retained resources persist with original bytes; removed inputs stay absent",
        "stationReadback": readback,
        "retainedAttachmentId": retained["id"], "removedAttachmentId": removed["id"],
        "nativeInputs": native,
        "operationIds": [
            "composer.attachment.choose", "composer.attachment.remove",
            "composer.attachment.readback",
        ],
    }
