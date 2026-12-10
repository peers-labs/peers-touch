"""Visible Chat message journeys on an already authenticated mixed pair."""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from typing import Any, TypeVar
from contextlib import AbstractContextManager

from tooling.acceptance.core import AcceptanceGate, DriverError, GateError
from tooling.acceptance.gates.chat.mixed_native_runtime import MixedNativeRuntime
from tooling.acceptance.gates.chat.native_support import cleanup_preserving_primary_failure
from tooling.acceptance.gates.mobile.simulator_runtime_binding import MobileSimulatorRuntimeBinding
from tooling.acceptance.gates.mobile.draft_restore import DraftRestoration
from tooling.acceptance.drivers.dom import DOMObservation, DOM_SET_VALUE


_DESKTOP_COMPOSER = '[data-pt-text-input="chat-composer"]'
_MOBILE_THREAD = '.chat-thread-page:not([hidden], [inert], [hidden] *, [inert] *)'
_MOBILE_COMPOSER = f'{_MOBILE_THREAD} textarea.message-composer-input'
_MOBILE_TYPING = f'{_MOBILE_THREAD} .chat-thread-header .header-title-stack'
_MOBILE_SEND = f'{_MOBILE_THREAD} [data-action-id="chat.send-message"]'
_MOBILE_RECEIPT = '[data-message-delivery="read"]'
MIXED_DIRECTIONS = frozenset({"desktop-to-mobile", "mobile-to-desktop"})
_T = TypeVar("_T")


def _is_visible(observation: dict[str, object], outcome: str) -> bool:
    return all(observation.get(key) is True for key in ("found", "visible", outcome))


def _attribute(name: str, value: str) -> str:
    if not value or any(char not in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_:-" for char in value):
        raise GateError(f"Invalid native Chat {name} identity")
    return f"[{name}={json.dumps(value)}]"


def _exercise_typing(
    *, write: Callable[[str], None], observe: Callable[[], AbstractContextManager[Any]],
    wait: Callable[[Callable[[], bool], str], bool], text: str, direction: str,
) -> dict[str, Any]:
    # Arm in the receiver's document before input. A later RPC cannot miss a
    # rendered pulse or reinterpret a stale positive as this sender's typing.
    with observe() as observation:
        write(f"draft-{text}")
        wait(
            lambda: observation.read()["matchedAtMs"] is not None,
            f"{direction} visible typing",
        )
        write("")
        wait(
            lambda: (state := observation.read())["clearedAtMs"] is not None
            and state["visible"] is False,
            f"{direction} visible typing clear",
        )
        return observation.read()


class MobileChatSurface:
    def __init__(self, runtime: MixedNativeRuntime, binding: MobileSimulatorRuntimeBinding,
                 client_id: str, timeout_seconds: float) -> None:
        self.runtime = runtime
        self.binding = binding
        self.client_id = client_id
        self.timeout = timeout_seconds

    def wait(self, predicate: Callable[[], _T], label: str) -> _T:
        return self.runtime.wait_until(predicate, label, timeout_seconds=self.timeout)

    def visible(self, selector: str, text: str = "") -> bool:
        return _is_visible(
            self.binding.semantic_observe(self.client_id, selector, expected_text=text),
            "matched",
        )

    def click(self, selector: str) -> None:
        self.wait(
            lambda: _is_visible(self.binding.semantic_click(self.client_id, selector), "activated"),
            f"{self.client_id} control {selector}",
        )

    def open(self, conversation_id: str, kind: str) -> None:
        self.draft_restoration().restore_visible()
        if self.visible(_MOBILE_THREAD):
            self.click(f"{_MOBILE_THREAD} .chat-thread-header > button:first-child")
        else:
            self.click('[data-action-id="mobile.tab.chat"]')
        mobile_row = _attribute("data-conversation-id", conversation_id)
        self.click(f"{mobile_row}:not([hidden] *, [inert] *)")
        self.wait(
            lambda: self.visible(
                f'{_MOBILE_THREAD}[data-product-surface="chat.{kind}-thread"] textarea.message-composer-input'
            ),
            f"{self.client_id} visible {kind} composer",
        )

    def write(self, text: str) -> None:
        self.runtime._wait_for_mobile_write_admission(
            self.client_id, timeout_seconds=self.timeout,
        )
        self.wait(
            lambda: _is_visible(
                self.binding.semantic_set_value(self.client_id, _MOBILE_COMPOSER, text), "updated",
            ),
            f"{self.client_id} composer input",
        )

    def send(self) -> None:
        self.click(_MOBILE_SEND)

    def observe_typing(self) -> AbstractContextManager[Any]:
        return self.binding.observe_rendered_state(
            self.client_id, _MOBILE_TYPING, ["Typing...", "正在输入..."], self.timeout,
        )

    def draft_restoration(self) -> DraftRestoration:
        return DraftRestoration(
            wait=self.wait, visible=self.visible, click=self.click,
            absent=lambda selector: self.binding.semantic_observe(
                self.client_id, selector,
            )["found"] is False,
            call_action=lambda action: self.runtime.call_action(self.client_id, action),
        )

    def wait_message(self, message_id: str, text: str, *, own: bool) -> None:
        row = self.message_row(message_id, own=own)
        self.wait(
            lambda: self.visible(f"{row} .message-text", text),
            f"{self.client_id} visible message {message_id}",
        )

    @staticmethod
    def message_row(message_id: str, *, own: bool) -> str:
        side = "mine" if own else "peer"
        return f"{_MOBILE_THREAD} .{side}" + _attribute("data-message-ulid", message_id)

    def wait_read(self, message_id: str) -> None:
        row = self.message_row(message_id, own=True)
        self.wait(
            lambda: self.visible(f"{row} {_MOBILE_RECEIPT}"),
            f"{self.client_id} visible read receipt",
        )

    def capture(self, capture_id: str) -> dict[str, Any]:
        return {
            "screenshot": self.binding.capture_screenshot(self.client_id, capture_id).to_dict(),
            "dom": self.binding.capture_web_dom(self.client_id, capture_id).to_dict(),
        }


class MixedNativeText:
    def __init__(
        self, runtime: MixedNativeRuntime, gate: AcceptanceGate, *,
        desktop_id: str, mobile_id: str, timeout_seconds: float,
    ) -> None:
        self.runtime = runtime
        self.gate = gate
        self.desktop = runtime.desktop_session(desktop_id)
        if self.desktop is None or runtime.mobile_binding is None:
            raise GateError("Visible Chat requires both bound native sessions")
        self.mobile = MobileChatSurface(runtime, runtime.mobile_binding, mobile_id, timeout_seconds)
        self.desktop_id = desktop_id
        self.mobile_id = mobile_id
        self.timeout = timeout_seconds

    def _wait(self, predicate: Callable[[], _T], label: str) -> _T:
        return self.runtime.wait_until(predicate, label, timeout_seconds=self.timeout)

    def _desktop_click(self, selector: str) -> None:
        element = self._wait(
            lambda: next((
                item for item in self.desktop.find_elements(selector)
                if item.is_displayed() and item.is_enabled()
            ), None),
            f"Desktop control {selector}",
        )
        element.click()

    def open(self, conversation_id: str, kind: str) -> None:
        if kind not in {"direct", "group"}:
            raise GateError(f"Unknown mixed Chat kind: {kind}")
        row = _attribute(
            "data-chat-session-ulid" if kind == "direct" else "data-chat-group-ulid",
            conversation_id,
        )
        self._desktop_click('[data-action-id="primary-nav.chat"]')
        self._desktop_click(row)
        pane = _attribute("data-chat-conversation-pane", conversation_id)
        self._wait(
            lambda: any(item.is_displayed() for item in self.desktop.find_elements(f"{pane} {_DESKTOP_COMPOSER}")),
            f"Desktop {kind} composer",
        )

        self.mobile.open(conversation_id, kind)

    def _write(self, client_id: str, text: str) -> None:
        if client_id == self.mobile_id:
            self.mobile.write(text)
            return
        actual = self.desktop.execute_script(
            DOM_SET_VALUE, _DESKTOP_COMPOSER, text,
        )
        if not isinstance(actual, dict) or not _is_visible(actual, "updated"):
            raise GateError("Desktop composer did not accept typed text")

    def _observe_typing(self, client_id: str) -> AbstractContextManager[Any]:
        if client_id == self.desktop_id:
            return DOMObservation(
                self.desktop, '[data-chat-typing-indicator="active"]',
                None, self.timeout,
            )
        return self.mobile.observe_typing()

    def _desktop_message_id(self, conversation_id: str, text: str, *, own: bool) -> str:
        pane = _attribute("data-chat-conversation-pane", conversation_id)
        rows = self.desktop.execute_script(
            """
const [pane, text, own] = arguments;
const visible = node => node && !node.closest('[hidden], [inert]')
  && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
return Array.from(document.querySelectorAll(pane + ' [data-message-ulid]'))
  .filter(row => row.classList.contains('is-own') === own && visible(row))
  .filter(row => {
    const body = row.querySelector('[data-message-text]');
    return visible(body) && body.textContent === text;
  })
  .map(row => row.getAttribute('data-message-ulid'));
""",
            pane, text, own,
        )
        if not isinstance(rows, list) or len(rows) > 1 or (rows and not isinstance(rows[0], str)):
            raise GateError("Desktop visible text must resolve to one unique message")
        return rows[0] if rows else ""

    def wait_desktop_message(self, conversation_id: str, text: str, *, own: bool) -> str:
        return self._wait(
            lambda: self._desktop_message_id(conversation_id, text, own=own),
            f"visible Desktop message in {conversation_id}",
        )

    def send_desktop(self, conversation_id: str, text: str) -> str:
        self._write(self.desktop_id, text)
        self._desktop_click("[data-chat-send]")
        return self.wait_desktop_message(conversation_id, text, own=True)

    def _desktop_draft(self, conversation_id: str) -> str:
        pane = _attribute("data-chat-conversation-pane", conversation_id)
        composer = self.desktop.find_element(f"{pane} {_DESKTOP_COMPOSER}")
        if not composer.is_displayed():
            raise GateError("Draft evidence requires the visible conversation composer")
        value = self.desktop.execute_script("return arguments[0].value;", composer)
        if not isinstance(value, str):
            raise GateError("Visible Desktop draft is not text")
        return value

    def prove_desktop_draft_isolation(
        self, direct_id: str, group_id: str, *, sample: str,
    ) -> dict[str, Any]:
        if direct_id == group_id:
            raise GateError("Draft isolation requires two different conversations")
        originals: dict[str, str] = {}
        expected = {
            direct_id: f"{sample}-direct-draft",
            group_id: f"{sample}-group-draft",
        }
        observations: dict[str, Any] = {}

        def restore_originals() -> dict[str, Any]:
            for kind, conversation_id in (("direct", direct_id), ("group", group_id)):
                if conversation_id not in originals:
                    continue
                self.open(conversation_id, kind)
                self._write(self.desktop_id, originals[conversation_id])
                self._wait(
                    lambda: self._desktop_draft(conversation_id) == originals[conversation_id],
                    f"{kind} original draft restored",
                )
            return {"draftsRestored": len(originals)}

        try:
            for kind, conversation_id in (("direct", direct_id), ("group", group_id)):
                self.open(conversation_id, kind)
                originals[conversation_id] = self._desktop_draft(conversation_id)
                self._write(self.desktop_id, expected[conversation_id])
                self._wait(
                    lambda: self._desktop_draft(conversation_id) == expected[conversation_id],
                    f"{kind} visible typed draft",
                )
            for kind, conversation_id in (("direct", direct_id), ("group", group_id)):
                self.open(conversation_id, kind)
                self._wait(
                    lambda: self._desktop_draft(conversation_id) == expected[conversation_id],
                    f"{kind} own draft restored after conversation switch",
                )
                capture_id = f"{sample}-{kind}-draft-restored"
                observations[kind] = {
                    "conversationId": conversation_id,
                    "visibleDraft": self._desktop_draft(conversation_id),
                    "screenshot": self.gate.save_screenshot(self.desktop, capture_id),
                    "dom": self.gate.save_dom(self.desktop, capture_id),
                }
        finally:
            cleanup_preserving_primary_failure(
                restore_originals, self.gate.report, "Desktop conversation drafts",
            )
        return observations

    def exchange(self, conversation_id: str, kind: str, *, sample: str) -> dict[str, Any]:
        self.open(conversation_id, kind)
        directions: dict[str, Any] = {}
        for direction, sender, receiver in (
            ("desktop-to-mobile", self.desktop_id, self.mobile_id),
            ("mobile-to-desktop", self.mobile_id, self.desktop_id),
        ):
            text = f"{sample}-{kind}-{direction}"
            try:
                typing_observation = _exercise_typing(
                    write=lambda value: self._write(sender, value),
                    observe=lambda: self._observe_typing(receiver),
                    wait=self._wait, text=text, direction=direction,
                )
            except (GateError, DriverError):
                self._capture_failed_exchange(conversation_id, None, kind, direction, sample)
                raise
            if sender == self.desktop_id:
                message_id = self.send_desktop(conversation_id, text)
            else:
                self.mobile.write(text)
                self.mobile.send()
                message_id = self.wait_desktop_message(conversation_id, text, own=False)
            try:
                self.mobile.wait_message(message_id, text, own=sender == self.mobile_id)
            except GateError:
                self._capture_failed_exchange(conversation_id, message_id, kind, direction, sample)
                raise
            # Semantic observation checks visible text; exact persisted content is a separate check.
            for client_id in (sender, receiver):
                self.runtime.wait_for_message(
                    client_id, conversation_id, message_id,
                    lambda value: value.get("plaintext") == text,
                    kind=kind, timeout_seconds=self.timeout,
                    description=f"{kind} {direction} exact readback on {client_id}",
                )
            if kind == "direct":
                if sender == self.desktop_id:
                    selector = _attribute("data-message-ulid", message_id) + ' [data-message-receipt="read"]'
                    self._wait(
                        lambda: any(item.is_displayed() for item in self.desktop.find_elements(selector)),
                        f"{direction} visible Desktop read receipt",
                    )
                else:
                    self.mobile.wait_read(message_id)
                peer_ptid = self.runtime.identities[receiver].ptid
                self.runtime.wait_for_message(
                    sender, conversation_id, message_id,
                    lambda value: peer_ptid in value.get("readByPtids", ()),
                    kind=kind, timeout_seconds=self.timeout,
                    description=f"{direction} recipient identity in sender readback",
                )
            capture_id = f"{sample}-{kind}-{direction}"
            self.gate.save_screenshot(self.desktop, capture_id)
            self.gate.save_dom(self.desktop, capture_id)
            directions[direction] = {
                "messageId": message_id, "plaintext": text,
                "sender": sender, "receiver": receiver,
                "desktopAndMobileVisible": True, "typingCleared": True,
                "typingObservation": typing_observation,
                "mobileCapture": self.mobile.capture(capture_id),
                **({"senderReceipt": "read"} if kind == "direct" else {}),
            }
        return directions

    def _capture_failed_exchange(
        self, conversation_id: str, message_id: str | None, kind: str, direction: str, sample: str,
    ) -> None:
        stage = "message" if message_id is not None else "typing"
        capture_id = f"{sample}-{kind}-{direction}-failed-{stage}"
        diagnostic: dict[str, Any] = {
            "conversationId": conversation_id, "failureStage": stage,
            "direction": direction, "supportingDiagnosticOnly": True,
        }
        if message_id is not None:
            diagnostic["messageId"] = message_id
        # Capture the failed UI before reading state. Never reconcile or retry
        # the Journey here: its original receiver-visible failure stays failed.
        operations = (
            ("mobileDom", lambda: self.mobile.binding.capture_web_dom(
                self.mobile_id, capture_id,
            ).to_dict()),
            ("mobileScreenshot", lambda: self.mobile.binding.capture_screenshot(
                self.mobile_id, capture_id,
            ).to_dict()),
            ("desktopDom", lambda: self.gate.save_dom(self.desktop, capture_id)),
            ("desktopScreenshot", lambda: self.gate.save_screenshot(self.desktop, capture_id)),
        )
        if message_id is None:
            projection_operations = (
                ("mobileProjection", lambda: self.runtime.call_action(
                    self.mobile_id, "messaging.projection.read",
                    {"conversationId": conversation_id},
                )),
                ("desktopProjection", lambda: self.runtime.call_action(
                    self.desktop_id, "typingProjection",
                    {"conversationId": conversation_id},
                )),
            )
        else:
            projection_operations = (
                ("mobileProjection", lambda: self.runtime.call_action(
                    self.mobile_id, "messaging.projection.read",
                    {"conversationId": conversation_id, "messageId": message_id},
                )),
                ("desktopProjection", lambda: self.runtime.call_action(
                    self.desktop_id, "interactionProjection",
                    {"conversationId": conversation_id,
                     "kind": "friend" if kind == "direct" else "group", "messageId": message_id},
                )),
            )
        for name, capture in operations + projection_operations:
            try:
                diagnostic[name] = capture()
            except Exception as error:
                diagnostic[name] = {"captureError": f"{type(error).__name__}: {error}"}
        self.gate.report.runtime.setdefault("failedChatDiagnostics", []).append(diagnostic)


def _projected_mobile_message_id(
    runtime: MixedNativeRuntime, client_id: str, conversation_id: str, text: str,
) -> str:
    projection = runtime.call_action(
        client_id, "messaging.projection.read",
        {"conversationId": conversation_id, "messageText": text},
    )
    messages = projection.get("messages") if isinstance(projection, Mapping) else None
    rows = messages.get(conversation_id, ()) if isinstance(messages, Mapping) else ()
    matches = [
        row.get("messageId") for row in rows
        if isinstance(row, Mapping) and row.get("plaintext") == text
    ]
    if len(matches) > 1:
        raise GateError("Mobile text matched multiple message identities")
    return matches[0] if matches and isinstance(matches[0], str) else ""


def exchange_mobile_pair_text(
    runtime: MixedNativeRuntime, *,
    first_id: str, second_id: str, conversation_id: str, kind: str,
    sample: str, timeout_seconds: float,
) -> dict[str, Any]:
    if runtime.mobile_binding is None or first_id == second_id:
        raise GateError("Mobile pairing requires two distinct bound clients")
    first, second = (
        MobileChatSurface(runtime, runtime.mobile_binding, client_id, timeout_seconds)
        for client_id in (first_id, second_id)
    )
    for surface in (first, second):
        surface.open(conversation_id, kind)
    result = {}
    for direction, sender, receiver in (("forward", first, second), ("reverse", second, first)):
        capture_id = f"{sample}-{kind}-{direction}"
        text = f"mobile-{capture_id}"
        typing_observation = _exercise_typing(
            write=sender.write, observe=receiver.observe_typing,
            wait=receiver.wait, text=text, direction=direction,
        )
        sender.write(text)
        sender.send()
        # This projection discovers the ID; both renderer assertions below are mandatory.
        message_id = sender.wait(
            lambda: _projected_mobile_message_id(runtime, sender.client_id, conversation_id, text),
            f"{direction} Mobile send identity",
        )
        sender.wait_message(message_id, text, own=True)
        receiver.wait_message(message_id, text, own=False)
        runtime.wait_for_message(
            receiver.client_id, conversation_id, message_id,
            lambda value: value.get("plaintext") == text,
            kind=kind, timeout_seconds=timeout_seconds,
            description=f"{direction} Mobile receiver exact readback",
        )
        if kind == "direct":
            sender.wait_read(message_id)
            receiver_ptid = runtime.identities[receiver.client_id].ptid
            runtime.wait_for_message(
                sender.client_id, conversation_id, message_id,
                lambda value: receiver_ptid in value.get("readByPtids", ()),
                kind=kind, timeout_seconds=timeout_seconds,
                description=f"{direction} Mobile sender readback with receiver PTID",
            )
        result[direction] = {
            "sender": sender.client_id, "receiver": receiver.client_id,
            "messageId": message_id, "plaintext": text,
            "typingCleared": True,
            "typingObservation": typing_observation,
            "senderCapture": sender.capture(capture_id),
            "receiverCapture": receiver.capture(capture_id),
            **({"senderReceipt": "read"} if kind == "direct" else {}),
        }
    return result
