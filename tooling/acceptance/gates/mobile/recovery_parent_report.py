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


def project_recovery_report(
    report: Mapping[str, Any], *, source: Mapping[str, Any],
    provisioning_run_id: str, evidence_run_id: str, evidence_workspace_id: str,
) -> dict[str, Any]:
    from tooling.acceptance.gates.mobile.simulator_social_e2e import (
        OPTIONAL_DIAGNOSTIC_SCOPE, SCENARIO_METADATA,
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
            or item.get("resource") not in {"product-harness", "appium-session", "ephemeral-capability-client"}
            or item.get("status") not in {"passed", "failed"}
            or item.get("clientId") not in {None, "sim-ios", "sim-ios-peer", "sim-ios-recovery"}
        ):
            raise GateError("Recovery cleanup has unknown fields")
        projected = {key: item[key] for key in ("clientId", "resource", "status") if key in item}
        if item.get("status") == "failed":
            projected["reason"] = "Recovery cleanup operation failed"
        result.append(projected)
    return result
