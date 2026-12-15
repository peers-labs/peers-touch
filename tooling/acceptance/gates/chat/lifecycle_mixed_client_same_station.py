#!/usr/bin/env python3
"""Prove Desktop<->Mobile same-Station interoperability."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import sys
import time
from typing import Any

from tooling.acceptance.core import (
    AcceptanceGate,
    GateError,
    REPO_ROOT,
)
from tooling.acceptance.core.evidence_store import current_artifact_ref, write_current_artifact
from tooling.acceptance.core.execution_budget import digest
from tooling.acceptance.core.redaction import redact_value
from tooling.acceptance.core.suite_execution import SuiteExecution
from tooling.acceptance.core.suite_runtime import RuntimeReuseContract, SuiteRuntimeAction
from tooling.acceptance.gates.chat.mixed_native_runtime import (
    MixedNativeRuntime,
    compact_json,
)
from tooling.acceptance.gates.chat.mixed_native_text import MIXED_DIRECTIONS, MixedNativeText
from tooling.acceptance.gates.chat.native_support import (
    cleanup_preserving_primary_failure,
)

GATE_ID = "chat-lifecycle-mixed-client-same-station-e2e"
REPORT_PATH = None
STEP_TIMEOUT = float(os.environ.get("CHAT_NATIVE_STEP_TIMEOUT_SECONDS", "120"))

REQUIRED_ASSERTIONS = frozenset({
    "direct_message_delivery",
    "group_message_delivery",
    "read_receipt_convergence",
    "typing_indicator_cross_client",
    "attachment_preview_parity",
    "conversation_list_sync",
    "desktop_drafts_isolated",
})
ENTRY_ASSERTIONS = frozenset({"station_login_chat_entry"})
RUNTIME_REUSE = {
    "scope": "suite",
    "entryCheckId": "station-login-chat",
    "scenarioIds": ["entry", "messaging"],
    "maxProvisioningRuns": 1,
    "maxClientLaunches": 2,
    "minWarmReuseRate": 0.5,
    "requireAttachOnlyScenarios": True,
    "requireReceiverVisibleProof": False,
    "allowClientReplacement": False,
}


class MixedClientSameStationGate(AcceptanceGate):
    """Desktop Alice <-> Mobile Charlie on Station primary."""

    gate_id = GATE_ID
    phase = "CCU-W06"
    bom = ("CCU-G06",)
    spec = ("chat-lifecycle-mixed-client",)
    report_path = REPORT_PATH
    evidence_dir = None

    def __init__(
        self,
        *,
        runtime: MixedNativeRuntime | None = None,
    ) -> None:
        super().__init__()
        self.runtime = runtime or MixedNativeRuntime.from_environment(
            self.gate_id
        )
        self.runtime_binding = self.runtime.desktop_binding
        self.report.manifest = self.runtime.manifest
        self.report.runtime.update(
            {
                "runtimeCell": "desktop-macos-native+ios-simulator",
                "journey": "mixed-client-same-station",
                "cleanup": {},
            }
        )

    def prepare_runtime(self) -> MixedNativeRuntime:
        for index, client_id in enumerate(("desktop-alice", "sim-ios-peer")):
            self.runtime.start_client(client_id, window_slot=index, window_count=2)
            self.report.add_actor(self.runtime.actor_runtime(client_id))
            self.suite.ledger.record(SuiteRuntimeAction.CLIENT_LAUNCH, resource_id=client_id)
            self.suite.ledger.record(SuiteRuntimeAction.LOGIN, resource_id=client_id)
        return self.runtime

    def verify_entry(self, runtime: MixedNativeRuntime) -> list[dict[str, Any]]:
        desktop = runtime.desktop_session("desktop-alice")
        desktop.semantic_click(desktop.find_element(
            '[data-pt-primary-nav="chat"] button, '
            '[data-pt-primary-nav="chat"] [role="button"]', 20,
        ))
        runtime.wait_until(
            lambda: any(element.is_displayed() for element in desktop.find_elements("[data-social-chat-layout]")),
            "Desktop native Chat surface", timeout_seconds=30,
        )
        binding = runtime._required_mobile_binding()
        binding.semantic_click("sim-ios-peer", '.mobile-tabbar [data-route-id="tab:chat"]')
        observed = binding.semantic_observe("sim-ios-peer", '[data-product-surface="shell.chat-tab"]')
        self.assert_condition("station_login_chat_entry", observed["visible"] is True)
        desktop_ref = self.save_screenshot(desktop, "entry-desktop")
        mobile_ref = binding.capture_screenshot("sim-ios-peer", "entry").to_dict()
        self.report.evidence["entry-mobile"] = mobile_ref
        return [{
            "assertionId": "station_login_chat_entry", "passed": True,
            "evidenceClass": "UI", "artifactRefs": [desktop_ref, mobile_ref],
        }]

    def verify_messaging(self, runtime: MixedNativeRuntime) -> list[dict[str, Any]]:
        if runtime is not self.runtime:
            raise GateError("Messaging Case must attach to the original Suite runtime")
        self.business_result = self._run_messaging()
        values = [
            {"assertionId": result.name, "passed": result.passed, "detail": result.detail}
            for result in self.report.assertions if result.name in REQUIRED_ASSERTIONS
        ]
        if {value["assertionId"] for value in values} != REQUIRED_ASSERTIONS:
            raise GateError("Mixed Chat producer did not execute its complete original assertion set")
        path = "evidence/mixed-same-station-observations.json"
        write_current_artifact(path, json.dumps(redact_value(values), sort_keys=True).encode(), repo_root=REPO_ROOT)
        reference = current_artifact_ref(path, repo_root=REPO_ROOT).to_dict()
        self.report.evidence["messaging-observations"] = reference
        return [{
            "assertionId": value["assertionId"], "passed": value["passed"],
            "evidenceClass": "HARNESS", "artifactRefs": [reference],
        } for value in values]

    def _cleanup_runtime(self, runtime: MixedNativeRuntime | None) -> None:
        # prepare may fail after acquiring one client; the owning runtime still
        # holds every partial resource and must unwind it.
        cleanup = cleanup_preserving_primary_failure(
            lambda: self.runtime.cleanup(save_desktop_log=self.save_app_log),
            self.report, "Mixed-client same-Station Suite",
        )
        self.report.runtime["cleanup"] = cleanup
        if cleanup.get("cleanupErrors"):
            raise GateError(f"Mixed-client same-Station cleanup failed: {compact_json(cleanup)}")

    def run(self) -> dict[str, Any]:
        source = self.runtime.manifest["source"]["commit"]
        epoch = self.runtime.manifest["runId"]
        self.suite = SuiteExecution(
            RuntimeReuseContract.from_dict(RUNTIME_REUSE),
            suite_runtime_id=epoch, source_digest=source,
            fixture_epoch=epoch, attempt_id=epoch,
        )
        try:
            self.suite.prepare(self.prepare_runtime, self._cleanup_runtime)
            clients = [self.runtime.identities[key] for key in ("desktop-alice", "sim-ios-peer")]
            if len({client.station_peer_id for client in clients}) != 1:
                raise GateError("Suite entry clients have different bound Stations")
            contract_digest = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
            identity = {
                "sourceDigest": source, "actor": digest([client.ptid for client in clients]),
                "client": digest([client.device_id for client in clients]),
                "station": clients[0].station_peer_id,
                "generation": epoch, "fixtureEpoch": epoch, "stateEpoch": epoch,
                "keyEpoch": epoch,
                "stepContract": digest([contract_digest, "verify_entry", sorted(ENTRY_ASSERTIONS)]),
            }
            messaging_identity = {
                **identity, "stepContract": digest([contract_digest, "verify_messaging", sorted(REQUIRED_ASSERTIONS)]),
            }
            entry = self.suite.produce(
                "entry", consumer_id="messaging", identity=identity,
                inputs_digest=digest({"gate": self.gate_id, "epoch": epoch}),
                assertion_ids=sorted(ENTRY_ASSERTIONS), operation=self.verify_entry,
            )
            self.suite.produce(
                "messaging", consumer_id=self.gate_id, identity=messaging_identity,
                inputs_digest=digest({"gate": self.gate_id, "epoch": epoch}),
                assertion_ids=sorted(REQUIRED_ASSERTIONS), operation=self.verify_messaging,
                prerequisites=[(result, identity) for result in entry],
                required_evidence_class="HARNESS",
            )
        finally:
            primary_error = sys.exc_info()[1]
            try:
                self.suite.close()
            except Exception as cleanup_error:
                if primary_error is None:
                    raise
                primary_error.add_note(f"Suite cleanup also failed: {cleanup_error}")
            finally:
                self.report.runtime["suiteDiagnostics"] = self.suite.diagnostics()

        def publish(report: Any, assertions: Any) -> dict[str, Any]:
            self.report.runtime["suiteRuntime"] = report
            evidence = {}
            path = "tooling/acceptance/gates/chat/lifecycle_mixed_client_same_station.py"
            for result in assertions:
                symbol = "ENTRY_ASSERTIONS" if result.assertion_id in ENTRY_ASSERTIONS else "REQUIRED_ASSERTIONS"
                observation = {
                    "assertionName": result.assertion_id, "passed": result.passed,
                    "evidenceClass": result.evidence_class, "artifactRefs": list(result.artifact_refs),
                }
                evidence[f"{path}#{symbol}:{result.assertion_id}"] = observation
                step = "verify_entry" if symbol == "ENTRY_ASSERTIONS" else "verify_messaging"
                evidence[f"{path}#MixedClientSameStationGate.{step}"] = observation
            self.report.runtime["requirementEvidence"] = evidence
            return {**self.business_result, "cleanup": self.report.runtime["cleanup"]}

        return self.suite.seal(publish)

    def _run_messaging(self) -> dict[str, Any]:
        desktop_id = "desktop-alice"
        mobile_id = "sim-ios-peer"
        try:
            desktop = self.runtime.identities[desktop_id]
            mobile = self.runtime.identities[mobile_id]
            if desktop.station_service_id != mobile.station_service_id:
                raise GateError("same-Station clients use different Stations")
            source_identity = self.runtime.source_identity()

            direct_id = self.runtime.create_direct(
                desktop_id,
                mobile_id,
                federation_id=desktop.federation_id,
                timeout_seconds=STEP_TIMEOUT,
            )
            visible = MixedNativeText(
                self.runtime, self, desktop_id=desktop_id, mobile_id=mobile_id,
                timeout_seconds=STEP_TIMEOUT,
            )
            sample = f"same-{time.time_ns()}"
            direct = visible.exchange(direct_id, "direct", sample=sample)
            self.assert_condition("direct_message_delivery", direct.keys() == MIXED_DIRECTIONS)
            self.assert_condition(
                "typing_indicator_cross_client",
                all(row["typingCleared"] for row in direct.values()),
            )
            self.assert_condition(
                "read_receipt_convergence",
                all(row["senderReceipt"] == "read" for row in direct.values()),
            )

            attachment_bytes = b"peers-touch mixed-client attachment\n"
            attachment_sha256 = hashlib.sha256(
                attachment_bytes
            ).hexdigest()
            staged = self.runtime.stage_attachment(
                mobile_id,
                conversation_id=direct_id,
                filename="mixed-client.txt",
                mime_type="text/plain",
                bytes_base64=base64.b64encode(attachment_bytes).decode("ascii"),
                sha256=attachment_sha256,
            )
            attachment_send = self.runtime.call_action(
                mobile_id,
                "messaging.send",
                {
                    "conversationId": direct_id,
                    "plaintext": "mixed attachment",
                    "attachmentStageIds": [staged["stageId"]],
                },
            )
            if not isinstance(attachment_send, dict):
                raise GateError("Mobile attachment send result is invalid")
            attachment_message_id = str(
                attachment_send.get("messageId") or ""
            )
            attachment_ids = attachment_send.get("attachmentIds")
            if (
                not attachment_message_id
                or not isinstance(attachment_ids, list)
                or len(attachment_ids) != 1
            ):
                raise GateError("Mobile attachment identity is incomplete")
            self.runtime.wait_for_message(
                desktop_id,
                direct_id,
                attachment_message_id,
                lambda value: value.get("plaintext") == "mixed attachment",
                kind="direct",
                timeout_seconds=STEP_TIMEOUT,
                description="Desktop receives Mobile attachment message",
            )
            opened = self.runtime.wait_until(
                lambda: self.runtime.open_attachment(
                    desktop_id,
                    str(attachment_ids[0]),
                ),
                "Desktop attachment local cache",
                timeout_seconds=STEP_TIMEOUT,
            )
            local_path = Path(str(opened.get("localPath") or ""))
            self.assert_condition(
                "attachment_preview_parity",
                (
                    local_path.is_file()
                    and hashlib.sha256(local_path.read_bytes()).hexdigest()
                    == attachment_sha256
                ),
                compact_json(
                    {
                        "attachmentId": attachment_ids[0],
                        "sha256": attachment_sha256,
                    }
                ),
            )

            group_id = self.runtime.create_group(
                desktop_id,
                (mobile_id,),
                federation_id=desktop.federation_id,
                name="CCU Same Station",
                timeout_seconds=STEP_TIMEOUT,
            )
            group = visible.exchange(group_id, "group", sample=sample)
            self.assert_condition("group_message_delivery", group.keys() == MIXED_DIRECTIONS)
            drafts = visible.prove_desktop_draft_isolation(direct_id, group_id, sample=sample)
            self.assert_condition("desktop_drafts_isolated", set(drafts) == {"direct", "group"})
            self.assert_condition(
                "conversation_list_sync",
                bool(
                    self.runtime.conversation_snapshot(
                        desktop_id,
                        direct_id,
                        kind="direct",
                    )
                )
                and bool(
                    self.runtime.conversation_snapshot(
                        mobile_id,
                        direct_id,
                        kind="direct",
                    )
                )
                and bool(
                    self.runtime.conversation_snapshot(
                        desktop_id,
                        group_id,
                        kind="group",
                    )
                )
                and bool(
                    self.runtime.conversation_snapshot(
                        mobile_id,
                        group_id,
                        kind="group",
                    )
                ),
            )
        finally:
            self.report.runtime["messagingAssertionsObserved"] = [
                assertion.name for assertion in self.report.assertions
                if assertion.name in REQUIRED_ASSERTIONS and assertion.passed
            ]

        missing = REQUIRED_ASSERTIONS - {
            assertion.name for assertion in self.report.assertions
        }
        if missing:
            raise GateError(
                f"required assertions are missing: {sorted(missing)}"
            )
        return {
            "sourceIdentity": source_identity,
            "stationServiceId": desktop.station_service_id,
            "directConversationId": direct_id,
            "groupConversationId": group_id,
            "visibleText": {"direct": direct, "group": group},
            "visibleDrafts": drafts,
        }


def main() -> int:
    return MixedClientSameStationGate().execute()


if __name__ == "__main__":
    raise SystemExit(main())
