"""Project the original Recovery observations before parent evidence writes."""
from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from typing import Any

from tooling.acceptance.core import ArtifactRef, GateError

_BASE_FIELDS = frozenset({
    "artifactKind", "gateId", "gate", "environment", "runtimeCell", "scenario",
    "status", "completionStatus", "proofStatus", "phase", "bom", "spec",
    "observedScope", "unprovenScope", "physicalDeviceClaimed", "stationMocksUsed",
})
_JOURNEY_IDS = frozenset({
    "commandId", "requestId", "payloadSha256", "conversationId", "baselineMessageId",
    "postRecoveryMessageId",
})
_JOURNEY_FLAGS = frozenset({
    "checkpointApplied", "draftRestartReadback", "historyRestartReadback", "draftDiscarded",
})
_JOURNEY_OBSERVATIONS = frozenset({
    "commandRecoveryMode", "receiverReadback", "postRecoveryReceiverReadback",
    "postRecoveryReceiverElapsedMs", "initialDevice", "initialReceiverDevice",
    "normalProcessRestart", "normalProcessRestartReadiness",
    "normalProcessRestartWriteAdmission", "normalProcessRestartDraftDecision",
    "normalProcessRestartBuildIdentity", "forcedProcessRestart",
    "forcedProcessRestartReadiness", "forcedProcessRestartWriteAdmission",
    "forcedProcessRestartDraftDecision", "forcedProcessRestartBuildIdentity",
    "forcedProcessRestartUi", "routeAttestationRenewal", "stationOutageUi",
    "stationRestart", "stationRestartWriteAdmission", "stationRestartUi",
    "mediaDraftRecovery", "recordedVoice", "recoveryProjection", "archiveRecovery",
})
_NATIVE_STARTUP_FAILURES = {
    "Recovery WDA policy source changed after preparation": "native-policy-source-changed",
    "Running Recovery WDA does not match its staged input policy": "native-policy-marker-mismatch",
    "Recovery WDA does not match the original Appium downstream session": "native-downstream-mismatch",
    "Recovery WDA listener belongs to another process": "native-listener-mismatch",
    "Recovery WDA listener changed during inspection": "native-listener-changed",
    "Recovery WDA process executable is different": "native-process-executable-mismatch",
    "Recovery WDA is not running the installed executable": "native-installed-executable-mismatch",
    "Recovery WDA installed executable differs from its original build": "native-build-bytes-mismatch",
    "Recovery WDA has no unique original built application": "native-build-ambiguous",
    "Recovery WDA has no unique original library product": "native-library-ambiguous",
    "Recovery WDA library product declaration changed": "native-library-declaration-changed",
    "Recovery WDA responder selected a different executable": "native-product-executable-mismatch",
    "Recovery WDA executable metadata is invalid": "native-product-metadata-invalid",
    "Recovery WDA executable escaped its original bundle": "native-product-path-mismatch",
    "Recovery WDA application is outside its original build": "native-build-path-mismatch",
    "Recovery WDA original or installed executable is missing": "native-build-missing",
    "Recovery WDA executable inspection expired": "native-inspection-expired",
    "Recovery WDA executable inspection failed": "native-inspection-failed",
    "Recovery original Appium logger probe failed": "native-appium-probe-failed",
    "Recovery original Appium logging is not isolated": "native-appium-probe-rejected",
    "Owned Mobile process group did not stop": "native-process-cleanup-failed",
}

_ARCHIVE_MESSAGE_FIELDS = frozenset({
    "eventId", "messageId", "eventSequence", "eventHash", "committedAtUnixMs",
    "senderPtid", "senderDeviceId", "originalPlaintextSha256", "editedTextSha256",
    "editedAtUnixMs", "replyToMessageId", "threadRootMessageId", "retracted", "hiddenForActor",
})


def _archive_object(value: object, fields: set[str] | frozenset[str]) -> Mapping[str, Any]:
    if not isinstance(value, Mapping) or set(value) != fields:
        raise GateError("Recovery archive observation has missing or unknown fields")
    return value


def _archive_id(value: object) -> str:
    if not isinstance(value, str) or not value or value != value.strip() or len(value.encode()) > 512:
        raise GateError("Recovery archive identity is invalid")
    return value


def _archive_integer(value: object) -> int:
    if type(value) is not int or not 0 < value <= 2**53 - 1:
        raise GateError("Recovery archive integer is invalid")
    return value


def _archive_hash(value: object, *, authority: bool = False) -> str:
    if not isinstance(value, str) or not re.fullmatch("[0-9a-f]{64}", value) or (
        authority and value == "0" * 64
    ):
        raise GateError("Recovery archive hash is invalid")
    return value


def require_archive_readback(
    value: object, *, selection: Mapping[str, Any], phase: str,
    scope: Mapping[str, Any] | None = None,
) -> Mapping[str, Any]:
    """Validate the original transaction observation, retaining explicit nulls."""
    _archive_object(selection, {"conversationId", "messageIds"})
    conversation_id = _archive_id(selection["conversationId"])
    ids = selection["messageIds"]
    if not isinstance(ids, list) or not 1 <= len(ids) <= 16:
        raise GateError("Recovery archive selection is invalid")
    if len(set(_archive_id(identity) for identity in ids)) != len(ids):
        raise GateError("Recovery archive selection contains duplicate messages")
    observed = _archive_object(value, {
        "profileId", "stationPeerId", "actorPtid", "deviceId", "capturePhase", "rows",
    })
    for key in ("profileId", "stationPeerId", "actorPtid", "deviceId"):
        _archive_id(observed[key])
        if scope is not None and observed[key] != scope.get(key):
            raise GateError("Recovery archive observation belongs to another native scope")
    if phase not in {
        "source_persisted_before_backup", "after_restore_commit_before_activate",
    } or observed["capturePhase"] != phase:
        raise GateError("Recovery archive capture phase is invalid")
    rows = _archive_object(observed["rows"], {"conversationId", "authorityHead", "messages"})
    if rows["conversationId"] != conversation_id:
        raise GateError("Recovery archive observation selected another conversation")
    head = _archive_object(rows["authorityHead"], {"eventSequence", "eventHash"})
    sequence = _archive_integer(head["eventSequence"])
    _archive_hash(head["eventHash"], authority=True)
    messages = rows["messages"]
    if not isinstance(messages, list) or len(messages) != len(ids):
        raise GateError("Recovery archive observation lost selected messages")
    for expected_id, message in zip(ids, messages, strict=True):
        _archive_object(message, _ARCHIVE_MESSAGE_FIELDS)
        if _archive_id(message["messageId"]) != expected_id:
            raise GateError("Recovery archive message identity or order changed")
        for key in ("eventId", "senderPtid", "senderDeviceId"):
            _archive_id(message[key])
        if _archive_integer(message["eventSequence"]) > sequence:
            raise GateError("Recovery archive message is newer than its committed head")
        _archive_integer(message["committedAtUnixMs"])
        _archive_hash(message["eventHash"], authority=True)
        _archive_hash(message["originalPlaintextSha256"])
        edited_hash, edited_time = message["editedTextSha256"], message["editedAtUnixMs"]
        if (edited_hash is None) != (edited_time is None):
            raise GateError("Recovery archive consumed edit is incomplete")
        if edited_hash is not None:
            _archive_hash(edited_hash)
            _archive_integer(edited_time)
        for key in ("replyToMessageId", "threadRootMessageId"):
            if message[key] is not None:
                _archive_id(message[key])
        for key in ("retracted", "hiddenForActor"):
            if type(message[key]) is not bool:
                raise GateError("Recovery archive redaction flag is invalid")
    return observed


def require_archive_preserved(
    source: object, after_backup: object, restored: object, *,
    selection: Mapping[str, Any], destination_scope: Mapping[str, Any],
) -> None:
    baseline = require_archive_readback(
        source, selection=selection, phase="source_persisted_before_backup",
    )
    after = require_archive_readback(
        after_backup, selection=selection, phase="source_persisted_before_backup",
    )
    target = require_archive_readback(
        restored, selection=selection, phase="after_restore_commit_before_activate",
        scope=destination_scope,
    )
    if after != baseline:
        raise GateError("Recovery archive source changed while its backup was being committed")
    if any(target[key] != baseline[key] for key in ("profileId", "stationPeerId", "actorPtid")):
        raise GateError("Recovery archive source and destination identities differ")
    if target["deviceId"] == baseline["deviceId"]:
        raise GateError("Recovery archive destination reused its source installation")
    if target["rows"] != baseline["rows"]:
        raise GateError("Recovery archive did not preserve every selected persisted field")


def require_settings_backup_ready(value: object, inventory: object) -> None:
    completion = _archive_object(value, {"operationId", "lifecycleGeneration", "result"})
    _archive_id(completion["operationId"])
    _archive_integer(completion["lifecycleGeneration"])
    result = _archive_object(completion["result"], {"state", "revisionId", "recoveryEpoch"})
    if result["state"] != "ready":
        raise GateError("Recovery Settings operation has not committed READY")
    revision, epoch = _archive_id(result["revisionId"]), _archive_integer(result["recoveryEpoch"])
    pools = _archive_object(inventory, {
        "revisionId", "recoveryEpoch", "endpointPrekeysAvailable", "recoveryPrekeysAvailable",
    })
    if _archive_id(pools["revisionId"]) != revision or _archive_integer(pools["recoveryEpoch"]) != epoch:
        raise GateError("Recovery backup and live inventory refer to different revisions")
    for key in ("endpointPrekeysAvailable", "recoveryPrekeysAvailable"):
        _archive_integer(pools[key])


ARCHIVE_ASSERTION_NAMES = (
    "visible-settings-ready-and-positive-current-inventory",
    "source-history-frozen-through-backup",
    "fresh-alice-committed-archive-before-activation",
    "persisted-original-edit-quote-thread-and-authority-preserved",
    "restored-edit-quote-and-thread-visible",
    "effective-body-only-ready-search",
    "retraction-clears-original-edit-and-search-with-control-retained",
    "encrypted-bidirectional-continuation-with-unchanged-bob",
)

ARCHIVE_CAPTURE_CLIENTS = {
    "backup-ready": "sim-ios",
    "history-edit-quote": "sim-ios-recovery",
    "history-quote-target": "sim-ios-recovery",
    "history-thread": "sim-ios-recovery",
    "search-edited": "sim-ios-recovery",
    "search-original": "sim-ios-recovery",
    "search-redactedEdited": "sim-ios-recovery",
    "search-redactedOriginal": "sim-ios-recovery",
    "search-control": "sim-ios-recovery",
    "retraction": "sim-ios-recovery",
    "continuation-forward": "sim-ios-peer",
    "continuation-reverse": "sim-ios-recovery",
}


def require_native_input_probe(value: object) -> Mapping[str, Any]:
    """Require the original parent's Cancel and producer/output observations."""
    probe = _archive_object(value, {
        "cancelled", "maskedInputObserved", "scopeDigest", "producer", "applicationOutput",
    })
    if probe["cancelled"] is not True or probe["maskedInputObserved"] is not True:
        raise GateError("Recovery native input Cancel or masking observation is absent")
    _archive_hash(probe["scopeDigest"])
    producer = _archive_object(probe["producer"], {
        "compiledPolicyDigest", "runningProducerChecked", "executableDigests", "xctest",
    })
    _archive_hash(producer["compiledPolicyDigest"])
    executables = _archive_object(producer["executableDigests"], {"runner", "library", "test"})
    for digest in executables.values():
        _archive_hash(digest)
    xctest = _archive_object(producer["xctest"], {
        "suppressionBeforeFormatting", "diagnosticFormatting", "suppressedDiagnosticCalls",
        "reportActivities", "emitOSLogs",
    })
    if (
        producer["runningProducerChecked"] is not True
        or xctest["suppressionBeforeFormatting"] is not True
        or type(xctest["diagnosticFormatting"]) is not int or xctest["diagnosticFormatting"] != 0
        or type(xctest["suppressedDiagnosticCalls"]) is not int or xctest["suppressedDiagnosticCalls"] < 3
        or xctest["reportActivities"] is not False or xctest["emitOSLogs"] is not False
    ):
        raise GateError("Recovery original native producer observations are unqualified")
    output = _archive_object(probe["applicationOutput"], {"rawStreamsInspected", "launches"})
    if (
        output["rawStreamsInspected"] is not True
        or not isinstance(output["launches"], Mapping) or not output["launches"]
    ):
        raise GateError("Recovery original native raw output inspection is absent")
    for index, observation in output["launches"].items():
        if not isinstance(index, str) or not re.fullmatch("[0-9]+", index):
            raise GateError("Recovery native output launch identity is invalid")
        launch = _archive_object(observation, {"processId", "streams"})
        _archive_integer(launch["processId"])
        streams = _archive_object(launch["streams"], {"stdout", "stderr", "unified"})
        for digest in streams.values():
            _archive_hash(digest)
    return probe


def require_archive_tail(value: object) -> Mapping[str, Any]:
    """Recheck mandatory observations before a Recovery PASS is projected."""
    archive = _archive_object(value, {
        "selection", "messageIds", "knownMessages", "source", "afterBackup", "restored",
        "destinationScope", "destinationPreparation", "destinationAuthentication",
        "destinationBuildIdentity", "backupCompletion", "inventory", "visibleHistory",
        "search", "redaction", "redactionUi", "continuation",
        "receiverScopeBefore", "receiverScopeAfter", "captures", "nativeInputProbe",
    })
    require_native_input_probe(archive["nativeInputProbe"])
    selection = archive["selection"]
    ids = _archive_object(archive["messageIds"], {"root", "quote", "thread", "edited", "control"})
    if not isinstance(selection, Mapping) or selection.get("messageIds") != list(ids.values()):
        raise GateError("Recovery archive roles do not bind the selected history")
    destination = _archive_object(archive["destinationScope"], {
        "profileId", "stationPeerId", "actorPtid", "deviceId",
    })
    require_settings_backup_ready(archive["backupCompletion"], archive["inventory"])
    require_archive_preserved(
        archive["source"], archive["afterBackup"], archive["restored"],
        selection=selection, destination_scope=destination,
    )
    known = _archive_object(archive["knownMessages"], set(ids.values()))
    source = archive["source"]
    rows = source["rows"]["messages"]
    by_id = {row["messageId"]: row for row in rows}
    for identity, hashes in known.items():
        _archive_object(hashes, {"originalPlaintextSha256", "editedTextSha256"})
        _archive_hash(hashes["originalPlaintextSha256"])
        if hashes["editedTextSha256"] is not None:
            _archive_hash(hashes["editedTextSha256"])
        if any(by_id[identity][key] != digest for key, digest in hashes.items()):
            raise GateError("Recovery archive differs from independently known plaintext hashes")
    if (
        by_id[ids["quote"]]["replyToMessageId"] != ids["root"]
        or by_id[ids["quote"]]["threadRootMessageId"] is not None
        or by_id[ids["thread"]]["replyToMessageId"] != ids["root"]
        or by_id[ids["thread"]]["threadRootMessageId"] != ids["root"]
        or known[ids["edited"]]["editedTextSha256"] is None
        or any(row["retracted"] or row["hiddenForActor"] for row in rows)
    ):
        raise GateError("Recovery archive did not preserve distinct edit/quote/thread history")
    preparation = archive["destinationPreparation"]
    if not isinstance(preparation, Mapping):
        raise GateError("Recovery archive lacks its original fresh-device preparation")
    provenance, created, observed, bound_source = (
        preparation.get("provenance"), preparation.get("preparation"),
        preparation.get("observation"), preparation.get("source"),
    )
    if (
        provenance != "machine-created" or preparation.get("progress") != "present"
        or preparation.get("content") is not None
        or not isinstance(created, Mapping) or not isinstance(observed, Mapping)
        or not isinstance(bound_source, Mapping) or bound_source.get("workspaceDigest") != "clean"
        or not isinstance(created.get("beforeProviderIds"), list)
        or not isinstance(preparation.get("providerId"), str) or not preparation["providerId"]
        or preparation["providerId"] in created["beforeProviderIds"]
        or observed.get("providerId") != preparation["providerId"] or observed.get("sessions") != []
    ):
        raise GateError("Recovery archive has no original empty-installation observation")
    auth = archive["destinationAuthentication"]
    build = archive["destinationBuildIdentity"]
    if (
        not isinstance(auth, Mapping) or not isinstance(build, Mapping) or not build
        or auth.get("stationPeerId") != destination["stationPeerId"]
        or auth.get("actorPtid") != destination["actorPtid"]
    ):
        raise GateError("Recovery archive destination authentication/build is absent")
    visible = _archive_object(archive["visibleHistory"], {
        "editedMessageId", "editedTextSha256", "editedLabel", "quoteMessageId",
        "quoteTargetMessageId", "quotePreview", "thread",
    })
    thread = _archive_object(visible["thread"], {"rootMessageId", "replyMessageId", "visibleMessageIds"})
    if (
        visible["editedMessageId"] != ids["edited"]
        or visible["editedTextSha256"] != known[ids["edited"]]["editedTextSha256"]
        or visible["editedLabel"] not in {"Edited", "edited", "已编辑"}
        or visible["quoteMessageId"] != ids["quote"] or visible["quoteTargetMessageId"] != ids["root"]
        or not isinstance(visible["quotePreview"], str) or not visible["quotePreview"]
        or thread["rootMessageId"] != ids["root"] or thread["replyMessageId"] != ids["thread"]
        or not isinstance(thread["visibleMessageIds"], list)
        or not {ids["root"], ids["thread"]}.issubset(thread["visibleMessageIds"])
    ):
        raise GateError("Recovery archive restored history was not visibly rendered")
    searches = _archive_object(archive["search"], {
        "edited", "original", "redactedEdited", "redactedOriginal", "control",
    })
    tokens: dict[str, str] = {}
    for key, expected in (
        ("edited", [ids["edited"]]), ("original", []),
        ("redactedEdited", []), ("redactedOriginal", []), ("control", [ids["control"]]),
    ):
        search = _archive_object(searches[key], {"nativeMessageIds", "visible"})
        ui = _archive_object(search["visible"], {"query", "messageIds", "coverage"})
        token = _archive_id(ui["query"])
        if search["nativeMessageIds"] != expected or ui["messageIds"] != expected or (
            not isinstance(ui["coverage"], list) or not ui["coverage"]
            or any(state != "1" for state in ui["coverage"])
        ):
            raise GateError("Recovery archive search was stale, partial or retained redacted text")
        tokens[key] = token
    if (
        tokens["edited"] == tokens["original"]
        or tokens["edited"] != tokens["redactedEdited"]
        or tokens["original"] != tokens["redactedOriginal"]
        or hashlib.sha256(tokens["edited"].encode()).hexdigest() != known[ids["edited"]]["editedTextSha256"]
        or hashlib.sha256(tokens["original"].encode()).hexdigest() != known[ids["edited"]]["originalPlaintextSha256"]
        or hashlib.sha256(tokens["control"].encode()).hexdigest() != known[ids["control"]]["originalPlaintextSha256"]
    ):
        raise GateError("Recovery archive search queries do not bind original and effective bodies")
    redaction = require_archive_readback(
        archive["redaction"], selection=selection, phase="source_persisted_before_backup",
        scope=destination,
    )
    for row in redaction["rows"]["messages"]:
        expected = dict(by_id[row["messageId"]])
        if row["messageId"] == ids["edited"]:
            expected.update(
                retracted=True, originalPlaintextSha256=hashlib.sha256(b"").hexdigest(),
                editedTextSha256=None, editedAtUnixMs=None,
            )
        if row != expected:
            raise GateError("Recovery retraction lost control history or retained plaintext")
    redaction_ui = _archive_object(archive["redactionUi"], {
        "messageId", "controlMessageId", "bodyAbsent", "controlVisible",
    })
    if (
        redaction_ui["messageId"] != ids["edited"] or redaction_ui["controlMessageId"] != ids["control"]
        or redaction_ui["bodyAbsent"] is not True or redaction_ui["controlVisible"] is not True
    ):
        raise GateError("Recovery retraction lacks its visible placeholder and retained control")
    continuation = _archive_object(archive["continuation"], {"forward", "reverse"})
    before, after = archive["receiverScopeBefore"], archive["receiverScopeAfter"]
    _archive_object(before, {"appiumSessionId", "providerId", "scope"})
    _archive_id(before["appiumSessionId"])
    _archive_id(before["providerId"])
    receiver_scope = before["scope"]
    if not isinstance(receiver_scope, Mapping) or (
        receiver_scope.get("phase") != "ACTIVE"
        or receiver_scope.get("activeStationPeerId") != destination["stationPeerId"]
        or not receiver_scope.get("activeActorPtid")
        or receiver_scope["activeActorPtid"] == destination["actorPtid"]
        or not receiver_scope.get("deviceId")
        or before != after
    ):
        raise GateError("Recovery encrypted continuation did not preserve Bob's original session")
    for name, direction in continuation.items():
        _archive_object(direction, {
            "messageId", "expectedPlaintextSha256", "plaintextSha256", "eventSequence", "senderPtid",
        })
        _archive_id(direction["messageId"])
        _archive_integer(direction["eventSequence"])
        _archive_hash(direction["expectedPlaintextSha256"])
        expected_sender = destination["actorPtid"] if name == "forward" else receiver_scope["activeActorPtid"]
        if (
            direction["plaintextSha256"] != direction["expectedPlaintextSha256"]
            or direction["senderPtid"] != expected_sender
        ):
            raise GateError("Recovery encrypted continuation was not decrypted by its receiver")
    captures = _archive_object(archive["captures"], set(ARCHIVE_CAPTURE_CLIENTS))
    for stage, client_id in ARCHIVE_CAPTURE_CLIENTS.items():
        capture_id = f"archive/{client_id}/{stage}"
        capture = _archive_object(captures[stage], {"clientId", "screenshot", "dom"})
        if capture["clientId"] != capture_id:
            raise GateError("Recovery archive capture belongs to another UI stage")
        for name, media_type, filename in (
            ("screenshot", "image/png", "screenshot.png"),
            ("dom", "text/html", "web-dom.html"),
        ):
            reference = ArtifactRef.from_dict(capture[name])
            if (
                reference.gate_id != "mobile-simulator-recovery-e2e"
                or reference.media_type != media_type
                or reference.path != f"mobile-simulator-social/recovery/{capture_id}/{filename}"
            ):
                raise GateError("Recovery archive capture is not from the original UI owner")
    return archive


def project_recovery_report(
    report: Mapping[str, Any], *, source: Mapping[str, Any],
    provisioning_run_id: str, evidence_run_id: str, evidence_workspace_id: str,
) -> dict[str, Any]:
    from tooling.acceptance.gates.mobile.simulator_social_e2e import (
        OPTIONAL_DIAGNOSTIC_SCOPE, SCENARIO_METADATA, SimulatorSocialGate,
    )

    allowed = _BASE_FIELDS | {
        "source", "runtime", "buildIdentity", "actorIdentityPreparation",
        "authentication", "journey", "captures", "assertions", "cleanup",
        "reason", "errorType", "blockedReason", "blockedResource",
        "runtimeDiagnostics", "cleanupReason",
    }
    if not _BASE_FIELDS.issubset(report) or set(report) - allowed:
        raise GateError("Recovery report has unknown or missing fields")
    if report["gateId"] != "mobile-simulator-recovery-e2e" or report["scenario"] != "recovery":
        raise GateError("Recovery report belongs to another Gate")
    status_fields = {
        "PASS": ("DONE", "PROVEN"),
        "FAIL": ("PARTIAL", "UNPROVEN"),
        "BLOCKED": ("BLOCKED", "UNPROVEN"),
    }
    if report["status"] not in status_fields or (
        report["completionStatus"], report["proofStatus"]
    ) != status_fields[report["status"]]:
        raise GateError("Recovery report terminal state is inconsistent")
    if report["status"] == "PASS":
        journey = report.get("journey")
        _archive_object(
            journey, _JOURNEY_IDS | _JOURNEY_FLAGS | _JOURNEY_OBSERVATIONS | {"scenario"},
        )
        if journey["scenario"] != "recovery" or any(
            journey[key] is not True for key in _JOURNEY_FLAGS
        ):
            raise GateError("Recovery PASS lost an original completed Journey step")
        for key in _JOURNEY_OBSERVATIONS - {"commandRecoveryMode", "postRecoveryReceiverElapsedMs"}:
            if not isinstance(journey[key], Mapping) or not journey[key]:
                raise GateError("Recovery PASS lacks an original Journey observation")
        elapsed = journey["postRecoveryReceiverElapsedMs"]
        if (
            journey["commandRecoveryMode"] not in {"automatic", "manual"}
            or type(elapsed) not in {int, float} or not 0 <= elapsed < float("inf")
        ):
            raise GateError("Recovery PASS has an invalid original receiver observation")
        archive = require_archive_tail(journey.get("archiveRecovery"))
        if archive["destinationPreparation"]["source"].get("head") != source["commit"]:
            raise GateError("Recovery archive creation is not bound to the current source")
        for capture in archive["captures"].values():
            for name in ("screenshot", "dom"):
                reference = ArtifactRef.from_dict(capture[name])
                if (
                    reference.workspace_id != evidence_workspace_id
                    or reference.run_id != evidence_run_id
                ):
                    raise GateError("Recovery archive capture does not bind the original run")
        reported_source = report.get("source")
        if not isinstance(reported_source, Mapping) or any(
            reported_source.get(key) != source[key] for key in ("commit", "workspaceDigest")
        ):
            raise GateError("Recovery PASS source does not match original admission")
        runtime = report.get("runtime")
        if not isinstance(runtime, Mapping) or not runtime:
            raise GateError("Recovery PASS lacks its original runtime observation")
        for field in ("authentication", "actorIdentityPreparation", "captures"):
            pair = _archive_object(report.get(field), {"sim-ios", "sim-ios-peer"})
            if any(not isinstance(value, Mapping) or not value for value in pair.values()):
                raise GateError("Recovery PASS lacks its original pair observations")
        # Recompute all original predicates at their existing producer. The
        # archive tail adds obligations; it cannot replace the retained pair.
        generated = SimulatorSocialGate._assertions_from_social_evidence(
            report_base=report, source_identity=reported_source, runtime_identity=runtime,
            authentication=report["authentication"],
            actor_identity_preparation=report["actorIdentityPreparation"],
            captures=report["captures"], journey_result=journey,
        )
        assertions = report.get("assertions")
        if (
            any(item["passed"] is not True for item in generated)
            or not isinstance(assertions, list)
            or len(assertions) != len(generated)
            or any(
                not isinstance(item, Mapping) or item.get("passed") is not True
                or not isinstance(item.get("name"), str) for item in assertions
            )
            or {item.get("name") for item in assertions} != {item["name"] for item in generated}
        ):
            raise GateError("Recovery PASS lacks original and archive assertions")
    metadata = SCENARIO_METADATA["recovery"]
    expected = {
        "artifactKind": "acceptance-gate-evidence-report",
        "gate": report["gateId"], "runtimeCell": report["gateId"],
        "environment": "mobile-direct-simulator",
        "phase": metadata["phase"], "bom": list(metadata["bom"]), "spec": list(metadata["spec"]),
        "observedScope": [
            "two isolated simulator clients",
            "two actors bound to one source-attested Station",
            "production Mobile Harness actions",
        ],
        "unprovenScope": list(OPTIONAL_DIAGNOSTIC_SCOPE),
        "physicalDeviceClaimed": False, "stationMocksUsed": False,
    }
    if any(report[key] != value for key, value in expected.items()):
        raise GateError("Recovery report fixed metadata is invalid")
    bound_source = {key: source[key] for key in ("commit", "workspaceDigest")}

    def observation(value: object) -> dict[str, object]:
        raw = json.dumps(
            {"source": bound_source, "provisioningRunId": provisioning_run_id,
             "evidenceRunId": evidence_run_id, "observation": value},
            sort_keys=True, separators=(",", ":"), allow_nan=False,
        ).encode()
        return {"observed": True, "observationDigest": hashlib.sha256(raw).hexdigest()}

    result = {key: report[key] for key in _BASE_FIELDS}
    result.update(source=bound_source, provisioningRunId=provisioning_run_id)
    for key in ("runtime", "buildIdentity", "authentication", "actorIdentityPreparation"):
        if key in report:
            result[key] = observation(report[key])
    if "journey" in report:
        journey = report["journey"]
        if not isinstance(journey, Mapping) or set(journey) - (
            _JOURNEY_IDS | _JOURNEY_FLAGS | _JOURNEY_OBSERVATIONS | {"scenario"}
        ):
            raise GateError("Recovery Journey has unknown fields")
        public_journey: dict[str, Any] = {"scenario": "recovery"}
        for key in _JOURNEY_IDS & journey.keys():
            value = journey[key]
            if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9._:/-]{1,256}", value):
                raise GateError("Recovery message identity is invalid")
            public_journey[key] = value
        for key in _JOURNEY_FLAGS & journey.keys():
            if type(journey[key]) is not bool:
                raise GateError("Recovery predicate must be a boolean")
            public_journey[key] = journey[key]
        for key in _JOURNEY_OBSERVATIONS & journey.keys():
            public_journey[key] = observation(journey[key])
            if key == "archiveRecovery" and report["status"] == "PASS":
                public_journey[key]["captures"] = {
                    stage: {
                        "clientId": capture["clientId"],
                        **{name: ArtifactRef.from_dict(capture[name]).to_dict()
                           for name in ("screenshot", "dom")},
                    } for stage, capture in journey[key]["captures"].items()
                }
        result["journey"] = public_journey
    if "assertions" in report:
        assertions = report["assertions"]
        if not isinstance(assertions, list) or any(
            not isinstance(item, Mapping) or set(item) != {"name", "passed"}
            or type(item["passed"]) is not bool
            or not isinstance(item["name"], str)
            or not re.fullmatch(r"[A-Za-z0-9:._-]{1,256}", item["name"])
            for item in assertions
        ):
            raise GateError("Recovery assertion projection is invalid")
        result["assertions"] = [dict(item) for item in assertions]
    if "captures" in report:
        if not isinstance(report["captures"], Mapping):
            raise GateError("Recovery captures must be an object")
        captures = {}
        for client_id, capture in report["captures"].items():
            if (
                client_id not in {"sim-ios", "sim-ios-peer"} or not isinstance(capture, Mapping)
                or set(capture) != {"clientId", "screenshot", "dom"}
                or capture["clientId"] != client_id
            ):
                raise GateError("Recovery capture projection is invalid")
            projected = {"clientId": client_id}
            for name, media_type in (("screenshot", "image/png"), ("dom", "text/html")):
                reference = ArtifactRef.from_dict(capture[name])
                if (
                    reference.workspace_id != evidence_workspace_id
                    or reference.gate_id != report["gateId"] or reference.run_id != evidence_run_id
                    or reference.media_type != media_type
                    or not reference.path.startswith(f"mobile-simulator-social/recovery/{client_id}/")
                ):
                    raise GateError("Recovery capture does not bind the original run")
                projected[name] = reference.to_dict()
            captures[client_id] = projected
        result["captures"] = captures
    result["cleanup"] = project_recovery_cleanup(report.get("cleanup", []))
    if report["status"] != "PASS":
        result["reason"] = "Recovery Journey or cleanup failed"
        # Only original typed failures with a closed, constant reason qualify.
        # Arbitrary exception text/type never enters the parent evidence output.
        reason = report.get("reason", report.get("blockedReason"))
        if report.get("errorType") == "ProvisioningError" and isinstance(reason, str):
            code = _NATIVE_STARTUP_FAILURES.get(reason)
            if code:
                result["failure"] = {"stage": "native-runtime", "code": code}
        if "blockedReason" in report:
            result["blockedReason"] = "Recovery parent prerequisite failed"
            result["blockedResource"] = "mobile-simulator-recovery-e2e"
    return result


def project_recovery_cleanup(cleanup: object) -> list[dict[str, Any]]:
    if not isinstance(cleanup, (list, tuple)):
        raise GateError("Recovery cleanup must be a list")
    result = []
    for item in cleanup:
        if (
            not isinstance(item, Mapping)
            or set(item) - {"clientId", "resource", "status", "errorType", "reason"}
            or item.get("resource") not in {
                "product-harness", "appium-session", "ephemeral-capability-client",
                "archive-destination-enrollment",
            }
            or item.get("status") not in {"passed", "failed"}
            or item.get("clientId") not in {None, "sim-ios", "sim-ios-peer", "sim-ios-recovery"}
        ):
            raise GateError("Recovery cleanup has unknown fields")
        projected = {key: item[key] for key in ("clientId", "resource", "status") if key in item}
        if item.get("status") == "failed":
            projected["reason"] = "Recovery cleanup operation failed"
        result.append(projected)
    return result
