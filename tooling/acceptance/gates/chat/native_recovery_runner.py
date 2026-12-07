#!/usr/bin/env python3
"""Prove visible 24-word recovery, including an inactive same-device Engine."""

from __future__ import annotations

import hashlib
import json
import os
import random
import shutil
import time
from pathlib import Path
from typing import Any, Callable

from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait

from tooling.acceptance.core import (
    AcceptanceGate,
    ActorRuntime,
    GateError,
    call_async_harness,
)
from tooling.acceptance.drivers.native import NativeDesktopRuntimeBinding
from tooling.acceptance.drivers.native.runtime import NativeLaunchOptions
from tooling.acceptance.drivers.tauri import TauriSession
from tooling.acceptance.gates.chat.native_support import (
    DEV_ACCOUNT_PASSWORD,
    NativeClientLifecycleLedger,
    async_harness,
    cleanup_preserving_primary_failure,
    commits_match,
    current_commit,
    current_workspace_digest,
    enter_chat_page,
    is_native_tauri_url,
    message_snapshot,
    native_runtime_source_identity,
    read_station_version,
    read_visible_recovery_phrase,
    assert_recovery_restore_open,
    assert_recovery_saved,
    assert_unsaved_recovery_backup,
    wait_for_committed_recovery_backup,
    wait_for_committed_recovery_restore,
    runtime_station_service,
    selected_native_runtime,
    send_text,
    shared_federation_id,
    verify_runtime_fixture_ready,
    wait_for_peer_key_bundle,
    wait_until,
)


REPORT_PATH = None
CLIENT_PORTS = {"alice": 4445, "bob": 4446}
STEP_TIMEOUT = float(os.environ.get("CHAT_NATIVE_STEP_TIMEOUT_SECONDS", "120"))
REQUIRED_ASSERTIONS = {
    "native_runtime",
    "actor_isolation",
    "alice_to_bob_plaintext",
    "alice_to_bob_delivered",
    "recovery_phrase_valid",
    "saved_message_same_device_restore",
    "saved_message_reinstall_restore",
    "consumed_edited_reply_before_backup",
    "consumed_edited_reply_same_device_restore",
    "consumed_edited_reply_reinstall_restore",
    "same_device_archive_database_replaced",
    "restarted_archive_database_replaced",
    "same_device_no_engine_restore",
    "reinstall_restore",
}

SELECTORS = {
    "settings_nav": '[data-pt-primary-nav="settings"]',
    "security_section": '[data-pt-section-item="security"]',
    "recovery_generate": "[data-recovery-generate]",
    "recovery_reveal": '[data-action-id="recovery-reveal"]',
    "recovery_backup": "[data-recovery-backup-create]",
    "saved": "[data-recovery-saved]",
    "recovery_restore_open": "[data-recovery-restore-open]",
    "recovery_restore_input": "[data-recovery-restore-input]",
    "recovery_restore_submit": "[data-recovery-restore-submit]",
    "saved_messages": "[data-chat-contact-self]",
}


def selected_runtime() -> tuple[
    dict[str, Any],
    dict[str, Any],
    NativeDesktopRuntimeBinding,
] | None:
    selected = selected_native_runtime(NativeRecoveryGate.gate_id)
    if selected is None:
        return None
    return selected.manifest, selected.actor_manifest, selected.binding


class NativeRecoveryGate(AcceptanceGate):
    gate_id = "chat-native-recovery-e2e"
    phase = "MP-W08"
    bom = ("MP-G07", "MP-G08", "MP-G12")
    spec = ("chat-native-visible-clients",)
    report_path = REPORT_PATH
    evidence_dir = (
        REPORT_PATH.parent / "chat-native-recovery-evidence"
        if REPORT_PATH is not None
        else None
    )

    def __init__(
        self,
        *,
        manifest: dict[str, Any] | None = None,
        actor_manifest: dict[str, Any] | None = None,
        runtime_binding: NativeDesktopRuntimeBinding | None = None,
    ) -> None:
        super().__init__()
        injected = (manifest, actor_manifest, runtime_binding)
        if any(value is not None for value in injected) and not all(
            value is not None for value in injected
        ):
            raise GateError(
                "runtime manifest, actor manifest, and runtime binding "
                "must be injected together"
            )
        selected_cell = os.environ.get(
            "PT_ACCEPTANCE_RUNTIME_CELL",
            "",
        ).strip()
        if selected_cell and runtime_binding is None:
            raise GateError(
                "selected Native Desktop runtime cell requires injected "
                "runtime resources"
            )
        if (
            selected_cell
            and runtime_binding is not None
            and runtime_binding.cell_id != selected_cell
        ):
            raise GateError(
                "injected Native Desktop runtime binding does not match "
                f"PT_ACCEPTANCE_RUNTIME_CELL={selected_cell}"
            )
        self.manifest = manifest
        self.actor_manifest = actor_manifest
        self.runtime_binding = runtime_binding
        if manifest is not None:
            station = runtime_station_service(manifest, "alice")
            source = manifest.get("source")
            self.station_url = str(station.get("endpoint") or "").rstrip("/")
            self.tested_commit = str(
                source.get("commit") if isinstance(source, dict) else ""
            )
            self.workspace_digest = str(
                source.get("workspaceDigest")
                if isinstance(source, dict)
                else ""
            )
            self.client_specs = {
                str(client.get("id")): client
                for client in manifest.get("clients", [])
                if isinstance(client, dict)
            }
            self.actor_specs = {
                str(actor.get("role")): actor
                for actor in (actor_manifest or {}).get("actors", [])
                if isinstance(actor, dict)
            }
            if set(self.client_specs) != {"alice", "bob"}:
                raise GateError(
                    "runtime manifest must allocate isolated Alice and Bob clients"
                )
            if set(self.actor_specs) != {"alice", "bob"}:
                raise GateError(
                    "actor manifest must contain canonical Alice and Bob identities"
                )
            self.report.manifest = manifest
        else:
            raise GateError(
                "Native recovery requires provisioned runtime resources"
            )
            self.tested_commit = current_commit()
            self.workspace_digest = current_workspace_digest()
            self.client_specs: dict[str, dict[str, Any]] = {}
            self.actor_specs: dict[str, dict[str, Any]] = {}
        if not self.station_url:
            raise GateError("Native recovery Station URL is required")
        self.steps: list[dict[str, Any]] = []
        self.clients: dict[str, TauriSession] = {}
        self.runtime_instances: list[TauriSession] = []
        self.client_lifecycles = NativeClientLifecycleLedger()
        self.ptids: dict[str, str] = {}
        self.device_ids: dict[str, str] = {}
        self.report.station_url = self.station_url
        self.report.runtime.update(
            {
                "runtimeCell": (
                    runtime_binding.cell_id
                    if runtime_binding is not None
                    else "native-tauri-embedded-webdriver"
                ),
                "journey": "reinstall-24-word-recovery-restore",
                "steps": self.steps,
                "cleanup": {},
            }
        )

    def step(
        self,
        name: str,
        action: Callable[[], Any],
        client: str = "",
    ) -> Any:
        started = time.monotonic()
        try:
            value = action()
        except Exception as error:
            self.steps.append(
                {
                    "step": name,
                    "client": client,
                    "status": "fail",
                    "durationMs": int((time.monotonic() - started) * 1000),
                    "error": str(error),
                }
            )
            raise
        self.steps.append(
            {
                "step": name,
                "client": client,
                "status": "pass",
                "durationMs": int((time.monotonic() - started) * 1000),
            }
        )
        return value

    def start_client(self, actor: str) -> None:
        if self.runtime_binding is None:
            raise GateError("Native Desktop runtime binding is required")
        self.start_injected_client(actor)

    def start_injected_client(self, actor: str) -> None:
        if self.runtime_binding is None:
            raise GateError("Native Desktop runtime binding is required")
        client = self.runtime_binding.create_bound_session(
            actor,
            NativeLaunchOptions(
                window_slot=("alice", "bob").index(actor),
                window_count=2,
            ),
        )
        self.runtime_instances.append(client)
        expected_ptid = str(self.actor_specs[actor].get("ptid") or "")
        self.client_lifecycles.register(client, expected_ptid)
        self.client_lifecycles.mark_live(client)
        self.register_driver(client)
        account_ref = str(
            self.actor_specs[actor].get("accountRef") or ""
        )
        login = async_harness(
            client,
            "loginWithPassword",
            {
                "account": account_ref.removeprefix("station-account:"),
                "password": DEV_ACCOUNT_PASSWORD,
            },
            timeout=30,
        )
        if not (login or {}).get("authenticated"):
            raise GateError(f"{actor} login did not authenticate")
        self.client_lifecycles.mark_authenticated(client)
        hydration = async_harness(
            client,
            "hydrateActiveActor",
            {},
            timeout=30,
        )
        ptid = str((hydration or {}).get("actorPtid") or "")
        if ptid != expected_ptid:
            raise GateError(
                f"{actor} login identity mismatch: "
                f"expected={expected_ptid} actual={ptid}"
            )
        if not is_native_tauri_url(client.get_current_url()):
            raise GateError(
                f"{actor} is not running in native Tauri WebView: "
                f"{client.get_current_url()}"
            )
        self.clients[actor] = client
        self.ptids[actor] = ptid
        device = async_harness(client, "getRealtimeDevice", {})
        device_id = str((device or {}).get("deviceId") or "")
        if not device_id:
            raise GateError(f"{actor}: messaging device ID is missing")
        self.device_ids[actor] = device_id
        self.report.add_actor(
            ActorRuntime(
                name=actor,
                runtime=self.runtime_binding.cell_id,
                port=client.port,
                gateway_port=client.gateway_port,
                profile=client.profile,
                storage_root=client.storage_root,
                pid=client.process_id,
            )
        )

    def open_conversation(self) -> str:
        alice = self.clients["alice"]
        bob = self.clients["bob"]
        for client in (alice, bob):
            enter_chat_page(client)
        # Cross-Station readiness: a shared Federation must be active before the
        # Direct is opened. The client still creates it peer-only; the Station
        # resolves the Federation from the two Home Stations.
        shared_federation_id(self.clients, ("alice", "bob"))
        wait_for_peer_key_bundle(
            alice,
            self.ptids["bob"],
            str(
                runtime_station_service(
                    self.manifest,
                    "bob",
                ).get("runtimeIdentity")
                or ""
            ),
        )
        created = async_harness(
            alice,
            "createDirectConversation",
            {"peerPtid": self.ptids["bob"]},
        )
        conversation_id = str((created or {}).get("conversationId") or "")
        if not conversation_id:
            raise GateError("Direct conversation creation returned no ID")
        for client in (alice, bob):
            async_harness(
                client,
                "syncFriendSession",
                {"sessionUlid": conversation_id},
            )
            WebDriverWait(client.driver, 30).until(
                lambda driver: driver.find_element(
                    By.CSS_SELECTOR,
                    '[data-pt-text-input="chat-composer"]',
                )
            )
        return conversation_id

    def prove_initial_delivery(self, text: str) -> None:
        alice = self.clients["alice"]
        bob = self.clients["bob"]
        self.step(
            "message.submitted",
            lambda: send_text(alice, text),
            "alice",
        )
        received = self.step(
            "message.received",
            lambda: wait_until(
                lambda: message_snapshot(bob, text),
                "bob exact plaintext",
            ),
            "bob",
        )
        self.assert_condition(
            "alice_to_bob_plaintext",
            text in str(received.get("text") or "")
            and bool(received.get("messageUlid")),
            f"message_id={received.get('messageUlid', '')}",
        )
        delivered = self.step(
            "receipt.delivered",
            lambda: wait_until(
                lambda: (
                    snapshot
                    if (snapshot := message_snapshot(alice, text))
                    and snapshot.get("receipt") in {"delivered", "read"}
                    else None
                ),
                "alice delivered receipt",
            ),
            "alice",
        )
        self.assert_condition(
            "alice_to_bob_delivered",
            delivered.get("receipt") in {"delivered", "read"},
            f"receipt={delivered.get('receipt', '')}",
        )

    def open_saved_messages(self, client: TauriSession) -> None:
        enter_chat_page(client)

        def visible(selector: str) -> Any:
            return next(
                (
                    element for element in client.driver.find_elements(By.CSS_SELECTOR, selector)
                    if element.is_displayed()
                ),
                None,
            )

        wait = WebDriverWait(client.driver, 30)
        entry_points = [
            SELECTORS["saved_messages"],
            '[data-action-id="segment.contacts"]',
            "[data-rail-current-tab]",
        ]

        def catalog_action(_driver: Any) -> str | None:
            return client.execute_script(
                """
                return arguments[0].find(selector => {
                  const element = document.querySelector(selector);
                  return element && element.getClientRects().length && !element.closest('[inert]');
                }) || null;
                """,
                entry_points,
            )

        if not catalog_action(client.driver):
            back = visible("[data-chat-narrow-back]")
            if back:
                back.click()
        selector = wait.until(catalog_action)
        if selector == "[data-rail-current-tab]":
            client.find_element(selector, 10).click()
            client.find_element('[data-action-id="chat.rail-tab.contacts"]', 10).click()
        elif selector != SELECTORS["saved_messages"]:
            client.find_element(selector, 10).click()
        wait.until(lambda driver: driver.execute_script("""
            const row = document.querySelector(arguments[0]);
            if (!row || !row.getClientRects().length || row.closest('[inert]')) return false;
            row.click();
            return true;
        """, SELECTORS["saved_messages"]))
        wait.until(lambda driver: driver.execute_script("""
            const pane = document.querySelector('[data-chat-conversation-pane^="direct-self-"]');
            return Boolean(pane?.querySelector('[data-pt-text-input="chat-composer"]')
              && !pane.closest('[inert]'));
        """))

    def saved_message_readback(self, client: TauriSession, text: str) -> dict[str, Any]:
        def committed_message() -> dict[str, Any] | None:
            return client.execute_script(
                """
                const pane = document.querySelector('[data-chat-conversation-pane^="direct-self-"]');
                if (!pane || pane.closest('[inert]')) return null;
                const row = Array.from(pane.querySelectorAll(
                  '[data-message-ulid][data-message-authority-sequence]'))
                  .find(e => e.getClientRects().length && e.innerText.includes(arguments[0])
                    && /^[1-9][0-9]*$/.test(e.dataset.messageAuthoritySequence));
                return row && { id: row.dataset.messageUlid,
                                conversation: pane.dataset.chatConversationPane,
                                sequence: row.dataset.messageAuthoritySequence,
                                edited: row.dataset.messageEdited,
                                replyTo: row.dataset.messageReplyTo,
                                threadRoot: row.dataset.messageThreadRoot } || null;
                """,
                text,
            )

        return wait_until(committed_message, "committed Saved Message", STEP_TIMEOUT)

    def save_message(self, text: str) -> dict[str, Any]:
        bob = self.clients["bob"]
        self.open_saved_messages(bob)
        send_text(bob, text)
        return self.saved_message_readback(bob, text)

    def saved_message_action(self, message_id: str, action: str) -> None:
        if action not in {"reply", "edit"}:
            raise GateError("unsupported recovery message action")
        bob = self.clients["bob"]
        row = bob.find_element(f'[data-message-ulid="{message_id}"]', 30)
        row.send_keys(Keys.ENTER)
        selector = (
            f'[data-message-action-overlay="toolbar"]'
            f'[data-message-action-message="{message_id}"]'
            f' [data-message-action="{action}"]'
        )
        button = WebDriverWait(bob.driver, 30).until(
            lambda driver: next(
                (element for element in driver.find_elements(By.CSS_SELECTOR, selector)
                 if element.is_displayed() and element.is_enabled()),
                None,
            )
        )
        button.click()

    def saved_reply_native_identity(self, row: dict[str, Any]) -> dict[str, Any]:
        snapshot = async_harness(
            self.clients["bob"],
            "engineInteractionSnapshot",
            {
                "actorPtid": self.ptids["bob"],
                "conversationId": row["conversation"],
                "messageId": row["id"],
            },
        )
        if not isinstance(snapshot, dict):
            raise GateError("recovery native message identity is missing")
        page = async_harness(
            self.clients["bob"], "engineMessages",
            {"actorPtid": self.ptids["bob"], "conversationId": row["conversation"]},
        )
        messages = page.get("messages") if isinstance(page, dict) else None
        message = next(
            (item for item in messages or []
             if isinstance(item, dict) and item.get("messageId") == row["id"]),
            None,
        )
        if message is None:
            raise GateError("recovery native message projection is missing")
        projection = snapshot.get("projection") or {}
        head = snapshot.get("authorityHead") or {}
        fields = (
            "eventId", "eventSequence", "replyToMessageId", "threadRootMessageId",
            "editedTextSha256", "editedAtUnixMs", "retracted", "hiddenForActor",
        )
        return {
            "projection": {field: projection.get(field) for field in fields},
            "authorityHead": head,
            "message": {
                field: message.get(field) for field in (
                    "messageId", "eventId", "eventSequence", "timestampUnixMs",
                    "replyToMessageId", "threadRootMessageId", "editedAtUnixMs",
                )
            } | {
                "plaintextSha256": hashlib.sha256(
                    str(message.get("plaintext") or "").encode(),
                ).hexdigest(),
                "editedTextSha256": hashlib.sha256(
                    str(message.get("editedText") or "").encode(),
                ).hexdigest(),
            },
        }

    def save_consumed_edited_reply(
        self, parent: dict[str, Any], original: str, edited: str,
    ) -> dict[str, Any]:
        bob = self.clients["bob"]
        self.saved_message_action(parent["id"], "reply")
        send_text(bob, original)
        before = self.saved_message_readback(bob, original)
        if before.get("replyTo") != parent["id"]:
            raise GateError("recovery reply did not retain its parent")
        self.saved_message_action(before["id"], "edit")
        send_text(bob, edited)
        row = self.saved_message_readback(bob, edited)
        identity = wait_until(
            lambda: (
                value if (
                    (value := self.saved_reply_native_identity(row))
                    and value["projection"].get("editedTextSha256")
                        == hashlib.sha256(edited.encode()).hexdigest()
                    and int(value["projection"].get("editedAtUnixMs") or 0) > 0
                    and int(value["authorityHead"].get("eventSequence") or 0)
                        > int(value["projection"].get("eventSequence") or 0)
                ) else None
            ),
            "consumed edited reply before backup",
            STEP_TIMEOUT,
        )
        self.assert_condition(
            "consumed_edited_reply_before_backup",
            row["id"] == before["id"] and row["sequence"] == before["sequence"]
            and row.get("replyTo") == parent["id"] and row.get("edited") == "true"
            and identity["projection"].get("replyToMessageId") == parent["id"]
            and bool(identity["projection"].get("eventId"))
            and identity["projection"].get("eventSequence") == int(row["sequence"])
            and identity["message"]["plaintextSha256"]
                == hashlib.sha256(original.encode()).hexdigest()
            and identity["message"]["editedTextSha256"]
                == hashlib.sha256(edited.encode()).hexdigest()
            and int(identity["message"].get("timestampUnixMs") or 0) > 0
            and identity["message"].get("replyToMessageId") == parent["id"]
            and (identity["message"].get("threadRootMessageId") or "")
                == (row.get("threadRoot") or "")
            and identity["projection"].get("retracted") is False
            and identity["projection"].get("hiddenForActor") is False
            and len(str(identity["authorityHead"].get("eventHash") or "")) == 64,
        )
        return {"row": row, "identity": identity, "text": edited}

    @staticmethod
    def native_database_identity(client: TauriSession) -> dict[str, Any]:
        root = Path(client.storage_root).resolve(strict=True)
        paths = [
            path for path in root.rglob("chat.main.db")
            if path.is_file() and not path.is_symlink()
            and path.resolve().is_relative_to(root)
        ]
        if len(paths) != 1:
            raise GateError("recovery requires one native scoped Chat database")
        path = paths[0]
        stat = path.stat()
        return {
            "relativePath": str(path.relative_to(root)),
            "device": stat.st_dev,
            "inode": stat.st_ino,
            "size": stat.st_size,
        }

    def wait_for_restore_control(self, client: TauriSession) -> None:
        projection: dict[str, Any] = {}

        def usable() -> bool:
            nonlocal projection
            projection = client.execute_script(
                """
                const shown = e => Boolean(e && e.getClientRects().length
                    && getComputedStyle(e).visibility === 'visible');
                const button = document.querySelector(arguments[0]);
                return {
                  controlTag: button?.tagName ?? null,
                  visible: shown(button),
                  inert: Boolean(button?.closest('[inert]')),
                  disabled: button?.matches(':disabled') ?? null,
                  ariaDisabled: button?.getAttribute('aria-disabled') ?? null,
                  securitySelected: document.querySelector(arguments[1])
                    ?.getAttribute('aria-current') ?? null,
                  backupStatusVisible: shown(document.querySelector('[data-recovery-upload]')),
                  backupRecorded: shown(document.querySelector('[data-recovery-upload][data-tone="success"]')),
                  feedback: [...document.querySelectorAll('.pt-toast[data-tone]')]
                    .filter(shown).map(e => e.dataset.tone)
                    .filter(t => ['success', 'danger', 'warning', 'info'].includes(t)),
                };
                """,
                SELECTORS["recovery_restore_open"], SELECTORS["security_section"],
            )
            return (
                projection.get("controlTag") == "BUTTON"
                and projection.get("visible") is True
                and projection.get("inert") is False
                and projection.get("disabled") is False
                and projection.get("ariaDisabled") != "true"
            )

        try:
            WebDriverWait(client.driver, STEP_TIMEOUT).until(lambda _: usable())
        except TimeoutException:
            # Never export a DOM dump, feedback body or recovery inputs.
            raise GateError(
                "visible Restore control did not become usable: "
                f"{json.dumps(projection, sort_keys=True)}",
            ) from None

    def generate_recovery_phrase(self) -> str:
        client = self.clients["bob"]
        client.find_element(SELECTORS["settings_nav"], 30).click()
        client.find_element(SELECTORS["security_section"], 30).click()
        client.find_element(SELECTORS["recovery_generate"], 30).click()
        client.find_element(SELECTORS["recovery_reveal"], 30).click()
        try:
            phrase = read_visible_recovery_phrase(client)
        finally:
            client.find_element(SELECTORS["recovery_reveal"], 30).click()
        previous_revision = assert_unsaved_recovery_backup(
            client, lambda: client.semantic_click(
                client.find_element(SELECTORS["recovery_backup"], 30),
            ),
        )
        # This negative attempt exercises the actual disabled UI semantically.
        # Its evidence must never claim delivery of a physical native click.
        self.report.runtime.setdefault("recoveryInputChecks", []).append({
            "actor": 'bob', "preAckAttempt": "SEMANTIC_NON_INTRUSIVE",
        })
        client.find_element(SELECTORS["saved"], 30).click()
        assert_recovery_saved(client)
        client.find_element(SELECTORS["recovery_backup"], 30).click()
        wait_for_committed_recovery_backup(client, previous_revision)
        return phrase

    def reinstall_and_restore(
        self, phrase: str, text: str, conversation_id: str,
        saved_text: str, saved_before: dict[str, Any], edited_before: dict[str, Any],
        *, without_engine: bool = False,
    ) -> None:
        bob = self.clients["bob"]
        before = async_harness(bob, "getRealtimeDevice", {})
        database_before = self.native_database_identity(bob)
        if without_engine:
            detached = bob.execute_async_script("""
                const done = arguments[arguments.length - 1];
                window.__TAURI__.core.invoke('messaging_acceptance_pause_lifecycle', {
                  input: { expected_actor_ptid: arguments[0], detach_engine: true },
                }).then(done).catch(error => done({error: String(error)}));
            """, self.ptids["bob"])
            if not isinstance(detached, dict) or detached.get("ok") is not True or detached.get("data", {}).get("engineDetached") is not True:
                raise GateError("recovery did not detach the matching profile engine")
            new_bob = bob
        else:
            self.stop_authenticated_client(bob)
            self.start_injected_client("bob")
            new_bob = self.clients["bob"]
        if self.ptids["bob"] != str(
            self.actor_specs["bob"].get("ptid") or ""
        ):
            raise GateError("Bob identity changed during recovery")
        new_bob.find_element(SELECTORS["settings_nav"], 30).click()
        new_bob.find_element(SELECTORS["security_section"], 10).click()
        self.wait_for_restore_control(new_bob)
        new_bob.find_element(SELECTORS["recovery_restore_open"], 10).click()
        assert_recovery_restore_open(new_bob)
        restore_input = new_bob.find_element(
            SELECTORS["recovery_restore_input"], 10
        )
        new_bob.execute_script(
            """
            const element = arguments[0];
            const value = arguments[1];
            const setter = Object.getOwnPropertyDescriptor(
              HTMLTextAreaElement.prototype, 'value'
            )?.set || Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype, 'value'
            )?.set;
            if (setter) setter.call(element, value);
            else element.value = value;
            element.dispatchEvent(new InputEvent('input', {
              bubbles: true, data: value, inputType: 'insertText',
            }));
            element.dispatchEvent(new Event('change', { bubbles: true }));
            """,
            restore_input,
            phrase,
        )
        new_bob.find_element(SELECTORS["recovery_restore_submit"], 10).click()
        wait_for_committed_recovery_restore(new_bob)
        resumed = wait_until(
            lambda: call_async_harness(
                new_bob, "resumeMessagingLifecycle", {"actorPtid": self.ptids["bob"]},
                namespace="chat", script_timeout=120,
            ),
            "recovered engine activation", 120,
        )
        enter_chat_page(new_bob)
        database_after = self.native_database_identity(new_bob)
        replaced = (
            database_before["relativePath"] == database_after["relativePath"]
            and database_before["device"] == database_after["device"]
            and database_before["inode"] != database_after["inode"]
            and database_after["size"] > 0
        )
        assertion = (
            "same_device_archive_database_replaced" if without_engine
            else "restarted_archive_database_replaced"
        )
        self.assert_condition(assertion, replaced)
        self.report.runtime.setdefault("archiveDatabaseReplacement", {})[assertion] = {
            "before": database_before, "after": database_after,
            "newInstallationClaimed": False,
        }
        self.open_saved_messages(new_bob)
        saved_after = self.saved_message_readback(new_bob, saved_text)
        self.assert_condition(
            "saved_message_same_device_restore" if without_engine else "saved_message_reinstall_restore",
            bool(saved_before.get("id")) and saved_after == saved_before,
            f"message_id={saved_after.get('id', '')}; sequence={saved_after.get('sequence', '')}",
        )
        edited_after = self.saved_message_readback(new_bob, edited_before["text"])
        native_after = self.saved_reply_native_identity(edited_after)
        assertion = (
            "consumed_edited_reply_same_device_restore" if without_engine
            else "consumed_edited_reply_reinstall_restore"
        )
        self.assert_condition(
            assertion,
            edited_after == edited_before["row"]
            and native_after == edited_before["identity"],
            f"message_id={edited_after.get('id', '')}; sequence={edited_after.get('sequence', '')}",
        )
        self.report.runtime.setdefault("consumedEditedReply", {})[assertion] = {
            "before": edited_before["identity"],
            "after": native_after,
            "visibleRowIdentityPreserved": edited_after == edited_before["row"],
        }
        for attempt in range(8):
            try:
                async_harness(
                    new_bob,
                    "syncFriendSession",
                    {"sessionUlid": conversation_id},
                )
                break
            except GateError:
                if attempt == 7:
                    raise
                time.sleep(3)
        restored = wait_until(
            lambda: message_snapshot(new_bob, text),
            "restored exact plaintext without active engine",
            120,
        )
        self.assert_condition(
            "same_device_no_engine_restore" if without_engine else "reinstall_restore",
            text in str(restored.get("text") or "")
            and bool(restored.get("messageUlid")),
            f"message_id={restored.get('messageUlid', '')}",
        )
        after = async_harness(new_bob, "getRealtimeDevice", {})
        if without_engine and before.get("deviceId") != after.get("deviceId"):
            raise GateError("recovery changed the authenticated installation device ID")
        self.report.runtime["sameDeviceNoEngineRestore"] = {
            "devicePreserved": True,
            "engineResumed": bool(resumed),
            "restoredMessageId": restored.get("messageUlid"),
        }
        fresh_text = f"post-recovery-delivery-{time.time_ns()}"
        self.prove_initial_delivery(fresh_text)

    def verify_fixture_ready(self) -> bool:
        verify_runtime_fixture_ready(
            self.manifest or {},
            self.actor_manifest or {},
        )
        return True

    def source_identity(
        self,
        station_live: dict[str, Any],
    ) -> dict[str, Any]:
        if self.runtime_binding is None or self.manifest is None:
            return {}
        identity = native_runtime_source_identity(
            gate_id=self.gate_id,
            manifest=self.manifest,
            runtime_binding=self.runtime_binding,
            station_live=station_live,
        )
        runtime_cell = identity["runtimeCell"]
        self.assert_condition(
            "source_build_runtime_identity",
            True,
            json.dumps(identity, sort_keys=True),
        )
        self.report.runtime.update(
            {
                "runtimeCellRunId": runtime_cell.get("runId"),
                "sourceIdentity": identity,
            }
        )
        return identity

    def stop_authenticated_client(self, client: TauriSession) -> None:
        errors = self.client_lifecycles.release(client)
        if errors:
            raise GateError(json.dumps(errors, sort_keys=True))

    def cleanup_clients(self) -> dict[str, Any]:
        if self.runtime_binding is None:
            raise GateError("Native Desktop runtime binding is required")
        cleanup_errors: list[dict[str, str]] = []
        for client in reversed(self.runtime_instances):
            try:
                self.stop_authenticated_client(client)
            except Exception as error:
                cleanup_errors.append(
                    {
                        "resource": f"client:{client.profile}",
                        "error": str(error),
                    }
                )
        for actor, client in self.clients.items():
            if not self.save_app_log(client, actor):
                cleanup_errors.append(
                    {
                        "resource": f"log:{client.profile}",
                        "error": "Native client log was not exported",
                    }
                )
        try:
            cleanup = self.runtime_binding.finalize_cleanup(
                self.runtime_instances,
                self.client_specs,
            )
        except Exception as error:
            cleanup = {
                "portsReleased": False,
                "processesReleased": False,
                "storageReleased": False,
                "logsReleased": False,
                "cleanupErrors": [
                    {
                        "resource": "runtime-binding",
                        "error": str(error),
                    }
                ],
            }
        binding_errors = cleanup.get("cleanupErrors")
        if isinstance(binding_errors, list):
            cleanup_errors.extend(
                error
                for error in binding_errors
                if isinstance(error, dict)
            )
        cleanup["cleanupErrors"] = cleanup_errors
        cleanup_passed = (
            bool(cleanup.get("portsReleased"))
            and bool(cleanup.get("processesReleased"))
            and bool(cleanup.get("storageReleased"))
            and bool(cleanup.get("logsReleased"))
            and not cleanup_errors
        )
        self.report.runtime["cleanup"] = cleanup
        if not cleanup_passed:
            raise GateError(
                "Native recovery cleanup failed: "
                f"{json.dumps(cleanup, sort_keys=True)}"
            )
        return cleanup

    def run(self) -> dict[str, Any]:
        version = self.step(
            "station.identity",
            lambda: read_station_version(self.station_url),
        )
        live_commit = str(version.get("build_commit") or "")
        if not commits_match(live_commit, self.tested_commit):
            raise GateError(
                "Station/client commit mismatch: "
                f"station={live_commit or 'missing'} client={self.tested_commit}"
            )

        source_identity = self.source_identity(version)
        self.step(
            "fixture.reset",
            self.verify_fixture_ready,
        )
        order = ["alice", "bob"]
        random.SystemRandom().shuffle(order)
        cleanup: dict[str, Any] = {}
        try:
            for actor in order:
                self.step(
                    "client.authenticated",
                    lambda actor=actor: self.start_client(actor),
                    actor,
                )
            self.assert_condition(
                "native_runtime",
                all(
                    is_native_tauri_url(client.get_current_url())
                    for client in self.clients.values()
                ),
            )
            self.assert_condition(
                "actor_isolation",
                len(set(self.ptids.values())) == 2
                and len(set(self.device_ids.values())) == 2
                and len({client.port for client in self.clients.values()}) == 2
                and len({client.storage_root for client in self.clients.values()}) == 2,
            )
            conversation_id = self.step(
                "conversation.open",
                self.open_conversation,
            )
            text = f"recovery-history-{time.time_ns()}"
            self.prove_initial_delivery(text)

            saved_text = f"recovery-saved-message-{time.time_ns()}"
            saved_before = self.step(
                "recovery.saved_message_committed",
                lambda: self.save_message(saved_text),
                "bob",
            )
            edited_before = self.step(
                "recovery.saved_reply_edited_and_consumed",
                lambda: self.save_consumed_edited_reply(
                    saved_before, f"recovery-original-{time.time_ns()}",
                    f"recovery-edited-{time.time_ns()}",
                ),
                "bob",
            )
            phrase = self.step(
                "recovery.generate",
                self.generate_recovery_phrase,
                "bob",
            )
            self.assert_condition(
                "recovery_phrase_valid",
                len(phrase.split()) == 24,
                f"word_count={len(phrase.split())}",
            )
            self.step(
                "recovery.same_device_no_engine_restore",
                lambda: self.reinstall_and_restore(
                    phrase, text, conversation_id, saved_text, saved_before, edited_before,
                    without_engine=True,
                ),
                "bob",
            )
            self.step(
                "recovery.reinstall_restore",
                lambda: self.reinstall_and_restore(
                    phrase, text, conversation_id, saved_text, saved_before, edited_before,
                ),
                "bob",
            )
            for actor in ("alice", "bob"):
                self.save_screenshot(self.clients[actor], actor)
                self.save_dom(self.clients[actor], actor)
        finally:
            cleanup = cleanup_preserving_primary_failure(
                self.cleanup_clients,
                self.report,
                "Native recovery",
            )
            self.report.runtime["steps"] = self.steps

        assertion_names = {assertion.name for assertion in self.report.assertions}
        missing = REQUIRED_ASSERTIONS - assertion_names
        if missing:
            raise GateError(f"required assertions are missing: {sorted(missing)}")
        return {
            "runtimeCell": (
                self.runtime_binding.cell_id
                if self.runtime_binding is not None
                else "native-tauri-embedded-webdriver"
            ),
            "journey": "reinstall-24-word-recovery-restore",
            "testedCommit": self.tested_commit,
            "testedWorkspaceDigest": self.workspace_digest,
            "stationLive": version,
            "sourceIdentity": source_identity,
            "launchOrder": order,
            "conversationId": conversation_id,
            "steps": self.steps,
            "cleanup": cleanup,
            "clients": {
                actor: {
                    "ptid": self.ptids[actor],
                    "deviceId": self.device_ids[actor],
                    "webdriverPort": self.clients[actor].port,
                    "gatewayPort": self.clients[actor].gateway_port,
                    "profile": self.clients[actor].profile,
                    "storageRoot": self.clients[actor].storage_root,
                }
                for actor in ("alice", "bob")
            },
        }


def main() -> int:
    runtime = selected_runtime()
    gate = (
        NativeRecoveryGate()
        if runtime is None
        else NativeRecoveryGate(
            manifest=runtime[0],
            actor_manifest=runtime[1],
            runtime_binding=runtime[2],
        )
    )
    return gate.execute()


if __name__ == "__main__":
    raise SystemExit(main())
