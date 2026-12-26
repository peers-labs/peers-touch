#!/usr/bin/env python3
"""Two-actor Mobile Messaging journeys on simulator runtime cells."""

from __future__ import annotations

import base64
import dataclasses
import hashlib
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ElementTree
from collections.abc import Callable, Mapping
from contextlib import nullcontext
from pathlib import Path
from typing import Any

from tooling.acceptance.core import (
    AcceptanceGate,
    ArtifactRef,
    ArtifactSession,
    DriverError,
    EphemeralGateClient,
    GateError,
    ProvisioningError,
    REPO_ROOT,
    RuntimeReuseContract,
    RUN_ID_ENV,
    RUN_WORKSPACE_ENV,
    SuiteRuntimeAction,
    SuiteRuntimeError,
    SuiteRuntimeLedger,
    load_runtime_manifest,
    require_runtime_service,
)
from tooling.acceptance.core.redaction import redact_text
from tooling.acceptance.drivers.dom import DOMObservation, DOM_OBSERVE, DOM_TARGET, observation_snapshot
from tooling.acceptance.gates.chat.mixed_native_text import _exercise_typing
from tooling.acceptance.gates.mobile.draft_restore import DraftRestoration, require_retained_drafts
from tooling.acceptance.gates.mobile.native_typing_diagnostics import observe_native_typing
from tooling.acceptance.fixtures.chat_native_actors import ACTOR_PASSWORD
from tooling.acceptance.gates.mobile.messaging_journey import (
    MobileMessagingJourney,
    MessagingActor,
)
from tooling.acceptance.gates.mobile.moments_cutover import (
    assert_public_composer_signed,
    canonical_public_post_id,
    open_mobile_moments_feed,
    open_mobile_moments_scope,
    read_mobile_moments_feed,
)
from tooling.acceptance.gates.mobile.recovery_backup_fixture import prepare_mobile_backup
from tooling.acceptance.gates.mobile.recovery_parent_report import (
    ARCHIVE_ASSERTION_NAMES,
    ARCHIVE_CAPTURE_CLIENTS,
    require_archive_tail,
    require_archive_readback,
    require_archive_preserved,
    require_native_input_probe,
    require_settings_backup_ready,
)
from tooling.acceptance.gates.mobile.simulator_e2e import (
    SimulatorAppiumSession,
    SimulatorCallbackRoutingGate,
    SimulatorGateBlocked,
    _redacted_markup,
    _validate_runtime_identity,
    _validate_source_identity,
)
from tooling.acceptance.gates.mobile.surface_audit import audit_keyboard_tree
from tooling.acceptance.gates.mobile.simulator_native_output import ios_native_output_callbacks
from tooling.acceptance.provisioners.preset_actor import retire_preset_actor_device


ENVIRONMENT_ID = "mobile-direct-simulator"
IOS_SOCIAL_ENVIRONMENT_ID = "mobile-social-ios-simulator"
SCENARIO_GATES = {
    "ios-social-parity": "mobile-social-ios-native",
    "social-convergence": "mobile-simulator-social-convergence-e2e",
    "chat": "mobile-simulator-chat-e2e",
    "chat-contacts": "mobile-simulator-chat-contacts-e2e",
    "recovery": "mobile-simulator-recovery-e2e",
    "recovery-ui": "mobile-simulator-recovery-ui-e2e",
    "moments": "mobile-simulator-moments-e2e",
    "storage-cache-cleanup": "chat-storage-cache-clear-e2e",
    "storage-batch-clear": "chat-storage-mobile-batch-clear-e2e",
    "storage-conversation-clear": "chat-storage-delete-reclaim-e2e",
    "storage-retention": "chat-storage-retention-e2e",
}
IOS_SOCIAL_PARITY_SCENARIOS = (
    "rc01-home-explore",
    "rc01-search-profile",
    "rc01-thread-reaction",
    "rc01-circles-publish",
    "rc01-recovery-lifecycle",
    "rc01-native-quality",
)
IOS_SOCIAL_RUNTIME_REUSE = RuntimeReuseContract.from_dict(
    {
        "scope": "suite",
        "entryCheckId": "mps-ios-functional",
        "scenarioIds": list(IOS_SOCIAL_PARITY_SCENARIOS),
        "maxProvisioningRuns": 1,
        "maxClientLaunches": 2,
        "minWarmReuseRate": 0.8,
        "requireAttachOnlyScenarios": True,
        "requireReceiverVisibleProof": True,
        "allowClientReplacement": True,
    }
)
CLIENT_ASSIGNMENTS = {
    "sim-ios": ("station", "alice"),
    "sim-ios-peer": ("station", "bob"),
}
SCENARIO_METADATA = {
    "ios-social-parity": {
        "phase": "MPS-09 iOS Social Parity",
        "bom": ["MPS-09", "MPS-RC01"],
        "spec": [
            "MPS-PA01",
            "MPS-PA02",
            "MPS-PA03",
            "MPS-PA04",
            "MPS-PA05",
            "MPS-PA07",
            "MPS-PA08",
            "MPS-PA09",
            "MPS-PA14",
            "MPS-PA15",
            "MPS-PA18",
            "MPS-PA19",
        ],
    },
    "social-convergence": {
        "phase": "W5 Simulator Social Convergence",
        "bom": ["W5", "W5-OWNER"],
        "spec": ["MS-AG06"],
    },
    "chat": {
        "phase": "W6A Simulator Direct And Group Chat",
        "bom": ["W5", "W5-OWNER", "W6A"],
        "spec": ["MS-AG04", "MS-AG06", "MS-AG09"],
    },
    "chat-contacts": {
        "phase": "W6A Simulator Chat Contacts And Groups",
        "bom": ["W5", "W5-OWNER", "W6A"],
        "spec": ["MS-AG04", "MS-AG06", "MS-AG09"],
    },
    "recovery": {
        "phase": "W4 Simulator Command And Draft Recovery",
        "bom": ["W4"],
        "spec": ["MS-AG04", "MS-AG09", "MS-AG10"],
    },
    "recovery-ui": {
        "phase": "W6D Simulator Recovery UI",
        "bom": ["W4", "W6D"],
        "spec": ["MS-AG04", "MS-AG08", "MS-AG09", "MS-AG10", "MS-AG11"],
    },
    "moments": {
        "phase": "W6B Simulator Moments Participation",
        "bom": ["W5", "W5-OWNER", "W6B"],
        "spec": ["MS-AG04", "MS-AG06", "MS-AG10"],
    },
    "storage-cache-cleanup": {
        "phase": "CSG-02 Mobile Cache Cleanup",
        "bom": ["CSG-G02"],
        "spec": ["chat-storage-cache-cleanup"],
    },
    "storage-batch-clear": {
        "phase": "CSG-BATCH Mobile Batch Clear",
        "bom": ["CSG-G07"],
        "spec": ["chat-storage-batch-clear"],
    },
    "storage-conversation-clear": {
        "phase": "CSG-05 Mobile Conversation Clear",
        "bom": ["CSG-G04"],
        "spec": ["chat-storage-conversation-clear"],
    },
    "storage-retention": {
        "phase": "CSG-03 Mobile Retention",
        "bom": ["CSG-G03"],
        "spec": ["chat-storage-retention"],
    },
}
OPTIONAL_DIAGNOSTIC_SCOPE = (
    "physical-device hardware behavior",
    "live provider browser authorization",
    "physical Keychain or AndroidKeyStore characteristics",
    "VoiceOver or TalkBack traversal",
    "OEM scheduler, picker, and pinned-hardware performance",
)
RECOVERY_RELAUNCH_ACTIONS = (
    "build.identity",
    "lifecycle.waitReady",
    "lifecycle.scope.read",
    "debug.snapshot.read",
    "messaging.projection.read",
    "reliability.draft.read",
    "station.route.snapshot",
    "recovery.archive.observation",
    "recovery.backup.completion",
    "recovery.backup.inventory",
)
MOBILE_STATION_OUTAGE_CAPABILITY_ID = "mobile.station-outage"
ROUTE_RENEWAL_TIMEOUT_SECONDS = 420.0
STATION_RESTART_TIMEOUT_SECONDS = 180.0


class SimulatorSocialGate(SimulatorCallbackRoutingGate):
    client_assignments = CLIENT_ASSIGNMENTS
    scenario_gates = SCENARIO_GATES
    scenario_metadata = SCENARIO_METADATA

    def __new__(cls, scenario: str, **kwargs: Any) -> SimulatorSocialGate:
        if scenario not in cls.scenario_gates:
            raise ValueError(f"unsupported Mobile social scenario: {scenario}")
        # AcceptanceGate checks the request closure before __init__. Bind the
        # selected scenario now rather than the inherited access Gate identity.
        return super().__new__(cls, gate_id=cls.scenario_gates[scenario])

    def __init__(
        self,
        scenario: str,
        **kwargs: Any,
    ) -> None:
        if scenario not in self.scenario_gates:
            raise ValueError(f"unsupported Mobile social scenario: {scenario}")
        self.gate_id = self.scenario_gates[scenario]
        self._parent_runtime = kwargs.pop("parent_runtime", None)
        super().__init__(**kwargs)
        self.scenario = scenario
        self.environment_id = (
            IOS_SOCIAL_ENVIRONMENT_ID
            if scenario == "ios-social-parity"
            else ENVIRONMENT_ID
        )
        self.suite_runtime_ledger: SuiteRuntimeLedger | None = None
        self.capability_client: EphemeralGateClient | None = None
        self._native_output_roots: list[tempfile.TemporaryDirectory] = []
        self.result_ref: ArtifactRef | None = None

    def execute(
        self, *, artifacts: Any = None, manifest: Mapping[str, Any] | None = None,
    ) -> int:
        if self.scenario == "recovery" and artifacts is None:
            # Construction/preflight still precedes the opaque parent call.
            with EphemeralGateClient.from_environment() as client:
                result = client.invoke(
                    "mobile.simulator.appium-session", "run_recovery_journey", {},
                    timeout_seconds=3600,
                )
                if set(result) != {"status", "resultRef"}:
                    raise GateError("Recovery parent result envelope is invalid")
                reference = ArtifactRef.from_dict(result["resultRef"])
                if (
                    reference.gate_id != self.gate_id
                    or reference.run_id != os.environ.get(RUN_ID_ENV)
                    or reference.workspace_id != os.environ.get(RUN_WORKSPACE_ENV)
                    or reference.path != "mobile-simulator-social/recovery/result.json"
                    or reference.media_type != "application/json"
                    or result["status"] not in {"PASS", "FAIL", "BLOCKED"}
                ):
                    raise GateError("Recovery parent report binding is invalid")
                status = result["status"]
            stream = sys.stdout if status == "PASS" else sys.stderr
            stream.write(f"{status}: {self.gate_id}\n")
            return {"PASS": 0, "FAIL": 1, "BLOCKED": 2}[status]
        if artifacts is not None and (
            self.scenario != "recovery" or self._parent_runtime is None or manifest is None
        ):
            raise GateError("Explicit Recovery writer requires its original parent")
        writer_context = (
            nullcontext(artifacts) if artifacts is not None
            else ArtifactSession(repo_root=REPO_ROOT, gate_id=self.gate_id)
        )
        with writer_context as artifacts:
            status = "FAIL"
            completion_status = "PARTIAL"
            proof_status = "UNPROVEN"
            exit_code = 1
            result: dict[str, Any]
            try:
                manifest = (
                    self._parent_runtime.validate_recovery_manifest(manifest)
                    if self._parent_runtime is not None
                    else self._load_social_manifest()
                )
                result = self._run_social_journey(artifacts, manifest)
                status = "PASS"
                completion_status = "DONE"
                proof_status = "PROVEN"
                exit_code = 0
            except SimulatorGateBlocked as error:
                status = "BLOCKED"
                completion_status = "BLOCKED"
                result = self._result_base("BLOCKED")
                result.update(
                    {
                        "blockedReason": (
                            "Recovery parent prerequisite failed"
                            if self._parent_runtime is not None else redact_text(error.reason)
                        ),
                        "blockedResource": (
                            self.gate_id if self._parent_runtime is not None else error.resource
                        ),
                    }
                )
                exit_code = 2
            except Exception as error:
                result = self._result_base("FAIL")
                result.update(
                    {
                        "reason": (
                            "Recovery parent operation failed"
                            if self._parent_runtime is not None else redact_text(str(error))
                        ),
                        "errorType": type(error).__name__,
                    }
                )
                result["runtimeDiagnostics"] = self._capture_runtime_failure(
                    artifacts,
                )
            finally:
                if self._parent_runtime is not None:
                    self._parent_runtime.begin_recovery_cleanup()
                self._cleanup_sessions(artifacts)
                for directory in self._native_output_roots:
                    directory.cleanup()
                self._native_output_roots = []
                if self.capability_client is not None:
                    try:
                        self.capability_client.close()
                    except Exception as error:
                        self.cleanup.append(
                            {
                                "resource": "ephemeral-capability-client",
                                "status": "failed",
                                "errorType": type(error).__name__,
                            }
                        )
                    else:
                        self.cleanup.append(
                            {
                                "resource": "ephemeral-capability-client",
                                "status": "passed",
                            }
                        )
                    self.capability_client = None

            cleanup_failed = any(
                item["status"] == "failed" for item in self.cleanup
            )
            suite_report, suite_cleanup_error = (
                self._finalize_suite_runtime(
                    cleanup_failed=cleanup_failed,
                )
            )
            if suite_report is not None:
                suite_report_ref = artifacts.write_json(
                    f"mobile-simulator-social/{self.scenario}/suite-runtime.json",
                    suite_report,
                    role=("mobile-social-ios-suite-runtime"
                          if self.scenario == "ios-social-parity"
                          else f"mobile-{self.scenario}-suite-runtime"),
                )
                result["suiteRuntime"] = {
                    "report": (
                        suite_report_ref.to_dict()
                        if isinstance(suite_report_ref, ArtifactRef)
                        else None
                    ),
                    "result": suite_report["result"],
                    "proofState": suite_report["proofState"],
                    "reportDigest": suite_report["reportDigest"],
                }
                if suite_cleanup_error:
                    result["suiteRuntime"]["cleanupError"] = (
                        suite_cleanup_error
                    )
                if suite_cleanup_error or suite_report["result"] != "PASS":
                    cleanup_failed = True

            if cleanup_failed:
                journey_succeeded = exit_code == 0
                status = "FAIL"
                completion_status = "PARTIAL"
                proof_status = "UNPROVEN"
                exit_code = 1
                result["cleanupReason"] = (
                    "simulator social cleanup was incomplete"
                )
                if journey_succeeded:
                    result["reason"] = result["cleanupReason"]
            result.update(
                {
                    "status": status,
                    "completionStatus": completion_status,
                    "proofStatus": proof_status,
                    "cleanup": list(self.cleanup),
                }
            )
            lifecycle_report = {
                "artifactKind": "mobile-simulator-social-lifecycle",
                "gateId": self.gate_id,
                "events": self.lifecycle,
            }
            if self._parent_runtime is not None:
                result = self._parent_runtime.project_recovery_report(result)
                lifecycle_report = self._parent_runtime.project_recovery_lifecycle(
                    lifecycle_report
                )
                self._parent_runtime.assert_recovery_source()
            artifacts.write_json(
                f"mobile-simulator-social/{self.scenario}/lifecycle.json",
                lifecycle_report,
                role="mobile-simulator-social-lifecycle",
            )
            self.result_ref = artifacts.write_json(
                f"mobile-simulator-social/{self.scenario}/result.json",
                result,
                role="mobile-simulator-social-result",
            )
            if self._parent_runtime is None:
                artifacts.complete(
                    status=status,
                    completion_status=completion_status,
                    proof_status=proof_status,
                    runtime={
                        "environment": self.environment_id,
                        "runtimeCell": self.gate_id,
                        "clients": sorted(
                            {
                                event["clientId"]
                                for event in self.lifecycle
                                if event.get("clientId")
                            }
                        ),
                        "physicalDeviceClaimed": False,
                    },
                )

        stream = sys.stdout if exit_code == 0 else sys.stderr
        stream.write(f"{status}: {self.gate_id}\n")
        return exit_code

    def _capture_runtime_failure(
        self,
        artifacts: ArtifactSession,
    ) -> list[dict[str, Any]]:
        diagnostics: list[dict[str, Any]] = []
        for session in self.sessions:
            client_id = session.client_id
            if self._parent_runtime is not None:
                try:
                    self._parent_runtime.require_recovery_export(client_id)
                except Exception:
                    diagnostics.append({
                        "clientId": client_id,
                        "captureErrorType": "RecoveryNativePromptExportDenied",
                    })
                    continue
            surface: dict[str, Any] = {}
            if self.scenario in {
                "chat", "chat-contacts", "ios-social-parity", "recovery", "recovery-ui",
            }:
                try:
                    session.switch_to_native()
                    native_ax = artifacts.write_bytes(
                        f"mobile-simulator-social/{self.scenario}/{client_id}/failure/native-ax.xml",
                        _redacted_markup(session.get_page_source()),
                        media_type="application/xml",
                        role=f"mobile-chat-failure-native-ax/{client_id}",
                    )
                    surface = {
                        "nativeAccessibility": native_ax.to_dict(),
                        **self._capture_client(artifacts, session, f"{client_id}/failure"),
                    }
                    surface["mediaCapture"] = self._mapping(
                        session.execute_async_script(
                            """
const done = arguments[arguments.length - 1];
const visible = node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0;
const state = {
  secureContext: window.isSecureContext,
  getUserMediaAvailable: typeof navigator.mediaDevices?.getUserMedia === 'function',
  mediaRecorderAvailable: typeof MediaRecorder === 'function',
  documentVisibility: document.visibilityState,
  recordingSurfaceVisible: Array.from(document.querySelectorAll(
    '[data-product-surface="chat.voice-recording"]'
  )).some(visible),
};
const check = window.__TAURI_INTERNALS__.invoke('permission_check', {kind: 'microphone'})
  .then(value => ({status: value.status, canRequest: value.canRequest}))
  .catch(() => ({checkFailed: true}));
Promise.race([check, new Promise(resolve => setTimeout(
  () => resolve({checkTimedOut: true}), 1500
))]).then(permission => done({...state, microphonePermission: permission}));
"""
                        ),
                        f"{client_id} media capture diagnostic",
                    )
                except Exception as error:
                    surface["captureErrorType"] = type(error).__name__
            try:
                lifecycle = self._mapping(
                    session.call_action(
                        "lifecycle.waitReady",
                        {"includeDiagnostics": True},
                    ),
                    f"{client_id} failed lifecycle",
                )
                social = self._mapping(
                    session.call_action("social.projection.read"),
                    f"{client_id} failed Social projection",
                )
                private_social = self._mapping(
                    session.call_action("moments.private.snapshot"),
                    f"{client_id} failed private Social projection",
                )
                ingress = social.get("ingress")
                public_ingress = (
                    {
                        key: ingress.get(key)
                        for key in (
                            "lifecycle",
                            "writeAdmissionOpen",
                            "staleDomains",
                            "dataQueueDepth",
                            "controlQueueDepth",
                        )
                    }
                    if isinstance(ingress, Mapping)
                    else None
                )
                value = {
                    "clientId": client_id,
                    "lifecycle": {
                        key: lifecycle.get(key)
                        for key in (
                            "phase",
                            "launchState",
                            "generation",
                            "errorKey",
                            "runtimes",
                            "runtimeErrors",
                        )
                    },
                    "social": {
                        "active": social.get("active"),
                        "lastReconcileAt": social.get("lastReconcileAt"),
                        "ingress": public_ingress,
                    },
                    "privateSocial": {
                        "publish": [
                            {
                                key: item.get(key)
                                for key in (
                                    "audienceKind",
                                    "state",
                                    "errorCode",
                                )
                                if item.get(key) is not None
                            }
                            for item in private_social.get("publish", [])
                            if isinstance(item, Mapping)
                        ],
                        "publishStateHistory": private_social.get(
                            "publishStateHistory",
                        ),
                        "report": private_social.get("report"),
                        "errorPresent": private_social.get("errorPresent"),
                    },
                }
                if surface:
                    value["chatSurface"] = surface
                if self.scenario == "chat":
                    try:
                        messaging = self._mapping(
                            session.call_action("messaging.projection.read"),
                            f"{client_id} failed Messaging projection",
                        )
                        runtime = messaging.get("runtime")
                        value["messaging"] = (
                            {
                                key: runtime.get(key)
                                for key in (
                                    "active", "deviceEnrolled", "laneSequence",
                                    "consumerEpoch", "conversationCount",
                                    "activationGeneration", "workerPhase",
                                )
                            }
                            if isinstance(runtime, Mapping)
                            else None
                        )
                    except Exception as error:
                        value["messagingReadError"] = {
                            "errorType": type(error).__name__,
                            "reason": redact_text(str(error)),
                        }
                if self._parent_runtime is not None:
                    value = self._parent_runtime.project_recovery_diagnostic(value)
                reference = artifacts.write_json(
                    f"mobile-simulator-social/{self.scenario}/"
                    f"{client_id}/failure-runtime.json",
                    json.loads(redact_text(json.dumps(value))),
                    role=f"mobile-simulator-social-failure-runtime:{client_id}",
                )
                diagnostics.append(
                    {
                        "clientId": client_id,
                        "artifact": reference.to_dict(),
                    }
                )
            except Exception as error:
                diagnostics.append(
                    {
                        "clientId": client_id,
                        "captureErrorType": type(error).__name__,
                        **({"chatSurface": surface} if surface else {}),
                    }
                )
        return diagnostics

    def _finalize_suite_runtime(
        self,
        *,
        cleanup_failed: bool,
    ) -> tuple[dict[str, Any] | None, str]:
        ledger = self.suite_runtime_ledger
        if ledger is None:
            return None, ""
        cleanup_error = ""
        if not cleanup_failed:
            try:
                ledger.record(SuiteRuntimeAction.CLEANUP_COMPLETE)
            except SuiteRuntimeError as error:
                cleanup_error = redact_text(str(error))
        return ledger.report(), cleanup_error

    def _load_social_manifest(self) -> dict[str, Any]:
        manifest_path = os.environ.get("PT_ACCEPTANCE_RUNTIME_MANIFEST", "")
        if not manifest_path:
            raise SimulatorGateBlocked(
                "PT_ACCEPTANCE_RUNTIME_MANIFEST is required",
                f"{self.environment_id}:manifest",
            )
        try:
            manifest = load_runtime_manifest(
                Path(manifest_path),
                self.gate_id,
            )
            require_runtime_service(manifest, "station", "station")
        except ProvisioningError as error:
            raise SimulatorGateBlocked(
                str(error),
                f"{self.environment_id}:manifest",
            ) from error
        if manifest.get("environmentId") != self.environment_id:
            raise SimulatorGateBlocked(
                "RuntimeManifest environment must be "
                f"{self.environment_id}",
                f"{self.environment_id}:environment",
            )
        return manifest

    def _run_social_journey(
        self,
        artifacts: ArtifactSession,
        manifest: Mapping[str, Any],
    ) -> dict[str, Any]:
        source_identity = _validate_source_identity(manifest)
        resources = self._required_object(
            manifest,
            "mobileSimulator",
            "RuntimeManifest",
        )
        self._reject_credentials(manifest, resources)
        runtime_identity = _validate_runtime_identity(resources)
        applications = self._required_object(
            resources,
            "applications",
            f"{self.environment_id} resources",
        )
        ios_application = self._required_object(
            applications,
            "ios",
            f"{self.environment_id} iOS application",
        )
        expected_build_identity = self._required_object(
            ios_application,
            "buildIdentity",
            f"{self.environment_id} iOS application",
        )
        appium = self._required_object(
            resources,
            "appium",
            f"{self.environment_id} resources",
        )
        server_url = self._required_text(
            appium,
            "serverUrl",
            f"{self.environment_id} Appium",
        )
        specs = self._client_specs(resources)
        sessions = {
            spec.client_id: self._start_social_session(
                artifacts,
                server_url,
                spec,
            )
            for spec in specs
        }
        build_identity = (
            {
                client_id: self._verify_build_identity(
                    session,
                    expected_build_identity,
                    f"{client_id} initial build identity",
                )
                for client_id, session in sessions.items()
            }
            if self.scenario == "recovery"
            else {}
        )
        actors = self._load_actors(artifacts, manifest)
        actor_identity_preparation = {
            client_id: self._prepare_actor_identity(
                sessions[client_id],
                actor.role,
            )
            for client_id, actor in actors.items()
            if client_id in sessions
        }
        journey = MobileMessagingJourney(
            timeout_seconds=30,
            sleep=(self._parent_runtime.recovery_sleep
                   if self._parent_runtime is not None else time.sleep),
        )
        authentication = {
            client_id: journey.authenticate(
                sessions[client_id],
                actor,
                password=ACTOR_PASSWORD,
            )
            for client_id, actor in actors.items()
            if client_id in sessions
        }
        sender = actors["sim-ios"]
        receiver = actors["sim-ios-peer"]
        if self.scenario == "ios-social-parity":
            journey_result = self._run_ios_social_parity_suite(
                artifacts=artifacts,
                manifest=manifest,
                source_identity=source_identity,
                sessions=sessions,
                actors=actors,
                journey=journey,
                journey_id=artifacts.run_id[-12:],
                capture_public_receiver=lambda: self._capture_client(
                    artifacts, sessions["sim-ios-peer"],
                    "sim-ios-peer/public-signed-mobile-received",
                )["screenshot"],
            )
        elif self.scenario == "social-convergence":
            journey_result = journey.run_social_convergence(
                sender_session=sessions["sim-ios"],
                receiver_session=sessions["sim-ios-peer"],
                sender=sender,
                receiver=receiver,
                journey_id=artifacts.run_id[-12:],
            )
            # Same-Station convergence must never fall back to Federation;
            # the reported scope is evidence that the Local Direct path ran.
            if journey_result.get("directScope") != "local":
                raise GateError(
                    "same-Station social convergence must prove Local Direct "
                    f"scope, got {journey_result.get('directScope')!r}"
                )
        elif self.scenario in {"chat", "chat-contacts"}:
            journey_result = journey.run_chat_contacts(
                sender_session=sessions["sim-ios"],
                receiver_session=sessions["sim-ios-peer"],
                sender=sender,
                receiver=receiver,
                journey_id=artifacts.run_id[-12:],
            )
            journey_result["scenario"] = self.scenario
            journey_result["nativeText"] = self.run_chat_native_text(
                artifacts=artifacts,
                sender_session=sessions["sim-ios"],
                receiver_session=sessions["sim-ios-peer"],
                conversations=journey_result,
                journey=journey,
                journey_id=artifacts.run_id[-12:],
            )
            if self.scenario == "chat":
                journey_result["nativeMedia"] = self.run_chat_native_media(
                    artifacts=artifacts,
                    sender_session=sessions["sim-ios"],
                    receiver_session=sessions["sim-ios-peer"],
                    conversations=journey_result,
                    journey=journey,
                    journey_id=artifacts.run_id[-12:],
                )
                journey_result["composerUx"] = self.run_chat_composer_ux(
                    artifacts=artifacts, sessions=sessions,
                    conversations=journey_result,
                )
            if self.scenario == "chat-contacts":
                journey_result["contactPreferencesAndClipboard"] = (
                    self._run_contact_preferences_and_clipboard(
                        sender_session=sessions["sim-ios"],
                        receiver_session=sessions["sim-ios-peer"],
                        sender=sender,
                        receiver=receiver,
                        journey=journey,
                        journey_id=artifacts.run_id[-12:],
                        expected_build_identity=expected_build_identity,
                    )
                )
                journey_result["nativeProfileImages"] = self._run_native_profile_images(
                    artifacts=artifacts,
                    session=sessions["sim-ios"],
                    actor=sender,
                    journey=journey,
                    expected_build_identity=expected_build_identity,
                )
        elif self.scenario == "recovery":
            journey_result = self._run_recovery_journey(
                artifacts=artifacts,
                sender_session=sessions["sim-ios"],
                receiver_session=sessions["sim-ios-peer"],
                sender=sender,
                receiver=receiver,
                journey=journey,
                journey_id=artifacts.run_id[-12:],
                expected_build_identity=expected_build_identity,
                source_spec=next(spec for spec in specs if spec.client_id == "sim-ios"),
                resources=resources,
                server_url=server_url,
            )
        elif self.scenario == "recovery-ui":
            journey_result = self._run_recovery_ui_journey(
                session=sessions["sim-ios"],
                journey_id=artifacts.run_id[-12:],
            )
        elif self.scenario == "moments":
            journey_result = self._run_moments_journey(
                sender_session=sessions["sim-ios"],
                receiver_session=sessions["sim-ios-peer"],
                sender=sender,
                receiver=receiver,
                journey=journey,
                journey_id=artifacts.run_id[-12:],
            )
            journey_result["nativeComposerImages"] = self._run_moment_draft_image_preview(
                sessions["sim-ios"], artifacts.run_id[-12:],
            )
        elif self.scenario == "storage-cache-cleanup":
            journey_result = self._run_storage_cache_cleanup_journey(
                session=sessions["sim-ios"],
                journey_id=artifacts.run_id[-12:],
            )
        elif self.scenario == "storage-batch-clear":
            journey_result = self._run_storage_batch_clear_journey(
                session=sessions["sim-ios"],
                journey_id=artifacts.run_id[-12:],
            )
        elif self.scenario == "storage-conversation-clear":
            journey_result = self._run_storage_conversation_clear_journey(
                session=sessions["sim-ios"],
                journey_id=artifacts.run_id[-12:],
            )
        elif self.scenario == "storage-retention":
            journey_result = self._run_storage_retention_journey(
                session=sessions["sim-ios"],
                journey_id=artifacts.run_id[-12:],
            )
        else:
            raise GateError(
                f"unsupported Mobile simulator scenario: {self.scenario}"
            )
        captures = {
            client_id: self._capture_client(
                artifacts,
                session,
                client_id,
            )
            for client_id, session in sessions.items()
        }
        report_base = self._result_base("PASS")
        # The proof contract (#163) rejects a bare PASS label: emit explicit,
        # evidence-derived assertions and fail closed before the report is
        # sealed if any already-enforced observation does not hold.
        assertions = self._assertions_from_social_evidence(
            report_base=report_base,
            source_identity=source_identity,
            runtime_identity=runtime_identity,
            authentication=authentication,
            actor_identity_preparation=actor_identity_preparation,
            captures=captures,
            journey_result=journey_result,
        )
        failed_assertions = [
            item["name"] for item in assertions if not item["passed"]
        ]
        if failed_assertions:
            raise GateError(
                "Mobile social evidence assertions failed: "
                + ", ".join(failed_assertions)
            )
        return {
            **report_base,
            "source": source_identity,
            "runtime": runtime_identity,
            "buildIdentity": build_identity,
            "actorIdentityPreparation": actor_identity_preparation,
            "authentication": authentication,
            "journey": journey_result,
            "captures": captures,
            "assertions": assertions,
        }

    def _start_social_session(
        self,
        artifacts: ArtifactSession,
        server_url: str,
        spec: Any,
    ) -> Any:
        session = (
            self._parent_runtime.allocate_recovery_session(spec)
            if self._parent_runtime is not None
            else self._create_session(server_url, spec)
        )
        if (
            self._parent_runtime is None
            and spec.platform == "ios" and isinstance(session, SimulatorAppiumSession)
        ):
            directory = tempfile.TemporaryDirectory(prefix="peers-mobile-native-output-")
            self._native_output_roots.append(directory)
            session.ios_launch, session.capture_native_output = ios_native_output_callbacks(
                directory=Path(directory.name), client_id=spec.client_id,
                device=spec.device.identifier, application_id=spec.build.application_id,
                writer=artifacts, sensitive_values=(ACTOR_PASSWORD,),
            )
        self.sessions.append(session)
        session.start()
        self._record(spec.client_id, "session-created")
        if spec.platform == "ios":
            self._preflight_ios(artifacts, session, spec)
        else:
            session.wait_for_ready()
            session.switch_to_app_webview()
            session.require_harness(list(spec.required_harness_actions))
        self._record(spec.client_id, "messaging-harness-ready")
        return session

    def _load_actors(
        self,
        artifacts: ArtifactSession,
        manifest: Mapping[str, Any],
    ) -> dict[str, MessagingActor]:
        raw_reference = manifest.get("actorManifest")
        if not isinstance(raw_reference, Mapping):
            raise SimulatorGateBlocked(
                "Mobile direct simulator actor manifest is missing",
                f"{self.environment_id}:actor-manifest",
            )
        try:
            reference = ArtifactRef.from_dict(raw_reference)
            if (
                reference.workspace_id != artifacts.store.workspace_id
                or reference.gate_id != self.gate_id
                or reference.run_id != artifacts.run_id
            ):
                raise ValueError("actor manifest identity mismatch")
            payload = artifacts.store.read_json(reference)
        except Exception as error:
            raise SimulatorGateBlocked(
                "Mobile direct simulator actor manifest is invalid",
                f"{self.environment_id}:actor-manifest",
            ) from error
        stations = self._required_object(
            payload,
            "stations",
            "Mobile social actor manifest",
        )
        actors: dict[str, MessagingActor] = {}
        for client_id, (service_id, role) in self.client_assignments.items():
            service = require_runtime_service(manifest, service_id, "station")
            station = self._required_object(
                stations,
                service_id,
                f"Mobile social actor manifest {service_id}",
            )
            entries = station.get("actors")
            if not isinstance(entries, list):
                raise SimulatorGateBlocked(
                    f"Mobile direct actor manifest {service_id} has no actors",
                    f"{self.environment_id}:actor-manifest",
                )
            actor = next(
                (
                    item
                    for item in entries
                    if isinstance(item, Mapping) and item.get("role") == role
                ),
                None,
            )
            if not isinstance(actor, Mapping):
                raise SimulatorGateBlocked(
                    f"Mobile direct actor manifest has no {role}",
                    f"{self.environment_id}:actor-manifest",
                )
            actors[client_id] = MessagingActor(
                client_id=client_id,
                role=role,
                station_url=self._required_text(
                    service,
                    "endpoint",
                    f"Mobile social service {service_id}",
                ),
                station_peer_id=self._required_text(
                    service,
                    "runtimeIdentity",
                    f"Mobile social service {service_id}",
                ),
                ptid=self._required_text(
                    actor,
                    "ptid",
                    f"Mobile social actor {role}",
                ),
                account_ref=self._required_text(
                    actor,
                    "accountRef",
                    f"Mobile social actor {role}",
                ),
                federated_handle=self._required_text(
                    actor,
                    "federatedHandle",
                    f"Mobile social actor {role}",
                ),
                federation_id=self._required_text(
                    actor,
                    "federationId",
                    f"Mobile social actor {role}",
                ),
            )
        if self.scenario == "ios-social-parity":
            service = require_runtime_service(manifest, "station", "station")
            station = self._required_object(
                stations,
                "station",
                "Mobile Social parity actor manifest station",
            )
            entries = station.get("actors")
            eve = next(
                (
                    item
                    for item in entries
                    if isinstance(item, Mapping)
                    and item.get("role") == "eve"
                ),
                None,
            ) if isinstance(entries, list) else None
            if not isinstance(eve, Mapping):
                raise SimulatorGateBlocked(
                    "Mobile Social parity actor manifest has no eve",
                    f"{self.environment_id}:actor-manifest",
                )
            actors["fixture-eve"] = MessagingActor(
                client_id="sim-ios",
                role="eve",
                station_url=self._required_text(
                    service,
                    "endpoint",
                    "Mobile Social parity service station",
                ),
                station_peer_id=self._required_text(
                    service,
                    "runtimeIdentity",
                    "Mobile Social parity service station",
                ),
                ptid=self._required_text(
                    eve,
                    "ptid",
                    "Mobile Social parity actor eve",
                ),
                account_ref=self._required_text(
                    eve,
                    "accountRef",
                    "Mobile Social parity actor eve",
                ),
                federated_handle=self._required_text(
                    eve,
                    "federatedHandle",
                    "Mobile Social parity actor eve",
                ),
                federation_id=self._required_text(
                    eve,
                    "federationId",
                    "Mobile Social parity actor eve",
                ),
            )
        return actors

    def _run_ios_social_parity_suite(
        self,
        *,
        artifacts: ArtifactSession,
        manifest: Mapping[str, Any],
        source_identity: Mapping[str, str],
        sessions: Mapping[str, Any],
        actors: Mapping[str, MessagingActor],
        journey: MobileMessagingJourney,
        journey_id: str,
        capture_public_receiver: Callable[[], Mapping[str, Any]],
    ) -> dict[str, Any]:
        sender_session = sessions["sim-ios"]
        receiver_session = sessions["sim-ios-peer"]
        sender = actors["sim-ios"]
        receiver = actors["sim-ios-peer"]
        eve = actors["fixture-eve"]
        fixture_epoch = self._required_text(
            manifest,
            "runId",
            "Mobile Social parity RuntimeManifest",
        )
        ledger = SuiteRuntimeLedger(
            IOS_SOCIAL_RUNTIME_REUSE,
            suite_runtime_id=f"mps-09-{journey_id}",
            source_digest=source_identity["commit"],
            fixture_epoch=fixture_epoch,
        )
        self.suite_runtime_ledger = ledger
        ledger.record(
            SuiteRuntimeAction.PROVISION,
            resource_id=f"{self.environment_id}:{fixture_epoch}",
        )
        ledger.record(
            SuiteRuntimeAction.ACCOUNT_PROVISION,
            resource_id="actors:alice,bob,eve",
        )
        for client_id in ("sim-ios", "sim-ios-peer"):
            ledger.record(
                SuiteRuntimeAction.CLIENT_LAUNCH,
                resource_id=f"client:{client_id}",
            )
            ledger.record(
                SuiteRuntimeAction.LOGIN,
                resource_id=f"login:{client_id}",
            )
        private_key_inventories = {
            client_id: self._prepare_private_keys(sessions[client_id])
            for client_id in ("sim-ios", "sim-ios-peer")
        }

        state: dict[str, Any] = {}
        scenario_runners = (
            (
                "rc01-home-explore",
                lambda: self._run_ios_home_explore(
                    sender_session,
                    receiver_session,
                    sender,
                    receiver,
                    journey_id,
                    state,
                    capture_public_receiver=capture_public_receiver,
                ),
            ),
            (
                "rc01-search-profile",
                lambda: self._run_ios_search_profile(
                    sender_session,
                    receiver,
                ),
            ),
            (
                "rc01-thread-reaction",
                lambda: self._run_ios_thread_reaction(
                    receiver_session,
                    journey_id,
                    state,
                    peer_session=sender_session,
                    capture_client=lambda session, stage: self._capture_client(
                        artifacts, session,
                        f"{session.client_id}/long-comments/{stage}",
                    ),
                ),
            ),
            (
                "rc01-circles-publish",
                lambda: self._run_ios_circles_publish(
                    sender_session,
                    receiver_session,
                    receiver,
                    journey_id,
                    state,
                ),
            ),
            (
                "rc01-recovery-lifecycle",
                lambda: self._run_ios_recovery_lifecycle(
                    sender_session,
                    eve,
                    journey,
                    journey_id,
                    state,
                ),
            ),
            (
                "rc01-native-quality",
                lambda: self._run_ios_native_quality(
                    receiver_session,
                ),
            ),
        )
        results: list[dict[str, Any]] = []
        for scenario_id, run_scenario in scenario_runners:
            ledger.record(
                SuiteRuntimeAction.SCENARIO_START,
                scenario_id=scenario_id,
            )
            started_at = time.monotonic()
            scenario_result = run_scenario()
            duration_seconds = time.monotonic() - started_at
            ledger.record(
                SuiteRuntimeAction.UI_ACTION,
                scenario_id=scenario_id,
                resource_id=scenario_result["uiAction"],
                duration_seconds=duration_seconds,
            )
            ledger.record(
                SuiteRuntimeAction.RECEIVER_ASSERTION,
                scenario_id=scenario_id,
                resource_id=scenario_result["receiverAssertion"],
            )
            ledger.record(
                SuiteRuntimeAction.SUPPORTING_OBSERVATION,
                scenario_id=scenario_id,
                resource_id=scenario_result["supportingObservation"],
            )
            ledger.record(
                SuiteRuntimeAction.SCENARIO_END,
                scenario_id=scenario_id,
            )
            results.append({
                "scenarioId": scenario_id,
                **scenario_result,
            })
        return {
            "scenario": "ios-social-parity",
            "runtimeCell": "MPS-RC01",
            "actors": {
                "alice": sender.ptid,
                "bob": receiver.ptid,
                "eve": eve.ptid,
            },
            "privateKeyInventories": private_key_inventories,
            "scenarios": results,
            "unprovenScope": [
                "Android",
                "cross-Station delivery",
                "Desktop interoperability",
                "full SOCIAL_MOBILE_DESKTOP_PARITY_PROVEN",
            ],
        }

    def _run_ios_home_explore(
        self,
        sender_session: Any,
        receiver_session: Any,
        sender: MessagingActor,
        receiver: MessagingActor,
        journey_id: str,
        state: dict[str, Any],
        *, capture_public_receiver: Callable[[], Mapping[str, Any]],
    ) -> dict[str, Any]:
        text = f"mps09-private-{journey_id}"
        public = assert_public_composer_signed(
            self, sender_session, receiver_session, sender.ptid, f"public-{journey_id}",
            capture_receiver=capture_public_receiver,
        )
        published = self._mapping(
            sender_session.call_action(
                "moments.publish",
                {"text": text, "audienceKind": 6,
                 "audience": {"kind": "CUSTOM_ALLOW", "actorPtids": [receiver.ptid]}},
            ),
            "MPS-09 private seed Moment",
        )
        post_id = self._text(
            published.get("postId"),
            "MPS-09 private seed post ID",
        )
        state["privatePostId"] = post_id
        state["privatePostText"] = text

        receiver_session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:moments"},
        )
        self._wait_ui(
            receiver_session,
            '[data-acceptance-id="social-moments-page"]',
            "Moments page",
        )
        open_mobile_moments_scope(self, receiver_session, "explore")
        self._click_ui(
            receiver_session,
            '[data-action-id="moments.feed.sort"]',
            "Explore sort sheet",
        )
        self._click_ui(
            receiver_session,
            '[data-acceptance-id="social-explore-sort-hot"]',
            "Explore hot sort",
        )
        open_mobile_moments_scope(self, receiver_session, "home")
        receiver_post = self._wait_for_moment(
            receiver_session,
            post_id,
            text,
        )
        self._wait_post_visible(receiver_session, post_id, text)
        owner_delete_ui = self._run_ios_public_moment_delete(
            sender_session, public["publicPostId"], f"public-{journey_id}",
        )
        return {
            "uiAction": "moments:home-explore-switch",
            "receiverAssertion": f"receiver-post:{post_id}",
            "supportingObservation": f"timeline-author:{sender.ptid}",
            "post": receiver_post,
            "ownerDeleteUi": owner_delete_ui,
            **public,
        }

    def _run_ios_public_moment_delete(
        self, session: Any, post_id: str, text: str,
    ) -> dict[str, Any]:
        if not canonical_public_post_id(post_id):
            raise GateError("Moment delete requires the authored public fixture ID")

        open_mobile_moments_scope(self, session, "home")
        card = f'[data-acceptance-id="social-moment-card"][data-post-id="{post_id}"]'
        trigger = f'{card} [data-acceptance-id="social-moment-actions"]'
        confirm = '[role="dialog"] [data-action-id="moment.delete-ok"]'
        cancel = '[role="dialog"] [data-action-id="moment.delete-cancel"]'

        def open_delete_dialog() -> None:
            self._click_ui(session, trigger, "Open authored Moment actions")
            self._click_ui(session, '[data-acceptance-id="social-moment-delete"]',
                           "Open authored Moment delete confirmation")

        self._wait_post_visible(session, post_id, text)
        open_delete_dialog()
        # A mounted button is insufficient: the original sheet left it underneath the tab bar.
        self._wait_ui(session, confirm, "Unobscured Moment delete confirmation")
        self._click_ui(session, cancel, "Cancel authored Moment deletion")
        self._wait_ui_absent(session, confirm, "Cancelled Moment delete dialog is closed")
        preserved = self._wait_post_visible(session, post_id, text)

        open_delete_dialog()
        self._click_ui(session, confirm, "Confirm authored Moment deletion")
        self._wait_ui_absent(session, confirm, "Committed Moment delete dialog is closed")
        self._wait_ui_attribute(session, '[data-acceptance-id="social-moments-page"]',
                                "data-feed-scope", "home", "Author feed remains visible")
        self._wait_ui_absent(session, card, "Exact authored Moment no longer rendered")
        return {"cancelReadback": preserved, "removedPostId": post_id}

    def _run_ios_search_profile(
        self,
        session: Any,
        receiver: MessagingActor,
    ) -> dict[str, Any]:
        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:moments"},
        )
        self._wait_ui(
            session,
            '[data-acceptance-id="social-moments-page"]',
            "Moments page before Search",
        )
        self._click_ui(
            session,
            '[data-action-id="moments.more"]',
            "Moments more menu before People search",
        )
        self._click_ui(
            session,
            '[data-action-id="moments.people-search"]',
            "Social Search",
        )
        self._wait_ui(
            session,
            '[data-acceptance-id="social-search-page"]',
            "Social Search page",
        )
        federation_selector = (
            '[data-acceptance-id="social-search-page"] '
            f'input[type="radio"][value="{receiver.federation_id}"]'
        )
        federation_control_selector = (
            '[data-acceptance-id="social-search-page"] '
            "label.pt-check-label:has("
            f'input[type="radio"][value="{receiver.federation_id}"])'
        )
        search_submit_selector = (
            '[data-action-id="social-search-run"]'
        )
        try:
            self._wait_ui(
                session,
                federation_selector,
                "Social Search Federation",
            )
        except GateError:
            diagnostic = session.execute_script(
                """
const page = document.querySelector(
  '[data-acceptance-id="social-search-page"]'
);
return {
  radios: Array.from(document.querySelectorAll(
    '[data-acceptance-id="social-search-page"] input[type="radio"]'
  )).map((input) => ({ value: input.value, checked: input.checked })),
  fieldsetCount: page ? page.querySelectorAll('fieldset').length : -1,
  pageText: page ? page.textContent?.slice(0, 400) : '',
};
""",
            )
            federation_probe = self._federation_context_probe(session)
            raise GateError(
                "Social Search Federation radios absent: "
                f"{json.dumps({'dom': diagnostic, 'federationProbe': federation_probe}, sort_keys=True)}"
            ) from None
        self._set_ui_value(
            session,
            '[data-acceptance-id="social-search-input"]',
            receiver.role,
            "Social Search query",
        )
        self._select_radio(
            session,
            federation_control_selector,
            federation_selector,
            search_submit_selector,
            "Social Search Federation",
        )
        self._click_ui(
            session,
            search_submit_selector,
            "Social Search submit",
        )
        result_selector = (
            '[data-acceptance-id="social-search-result"]'
            f'[data-actor-ptid="{receiver.ptid}"]'
        )
        self._wait_ui(session, result_selector, "Social Search result")
        self._click_ui(session, result_selector, "Social Search result")
        profile_selector = (
            '[data-acceptance-id="social-profile-page"]'
            f'[data-profile-actor-ptid="{receiver.ptid}"]'
        )
        self._wait_ui(session, profile_selector, "Social Profile page")
        self._wait_ui(
            session,
            '[data-acceptance-id="social-profile-authored-posts"]',
            "Social Profile authored posts",
        )
        return {
            "uiAction": f"search-open-profile:{receiver.ptid}",
            "receiverAssertion": f"profile-visible:{receiver.ptid}",
            "supportingObservation": (
                f"federation:{receiver.federation_id}"
            ),
        }

    def _run_ios_circles_publish(
        self,
        sender_session: Any,
        receiver_session: Any,
        receiver: MessagingActor,
        journey_id: str,
        state: dict[str, Any],
    ) -> dict[str, Any]:
        open_mobile_moments_feed(self, sender_session)
        self._click_ui(
            sender_session,
            '.mobile-moments-scopes [data-action-id="segment.circles"]',
            "Social Circles",
        )
        self._wait_ui(
            sender_session,
            '[data-acceptance-id="social-circles-page"]',
            "Social Circles page",
        )
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-circle-create-open"]',
            "Create Circle",
        )
        circle_name = f"MPS09 {journey_id}"
        renamed_circle = f"{circle_name} renamed"
        self._set_ui_value(
            sender_session,
            '[data-acceptance-id="social-circle-create-name"]',
            circle_name,
            "Circle name",
        )
        self._set_ui_value(
            sender_session,
            '[data-acceptance-id="social-circle-create-description"]',
            "MPS-09 iOS same-Station audience",
            "Circle description",
        )
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-circle-create-submit"]',
            "Create Circle submit",
        )
        circle_id = self._wait_ui_attribute_value(
            sender_session,
            '[data-acceptance-id="social-circle-detail"]',
            "data-circle-id",
            "Circle detail",
        )
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-circle-add-members"]',
            "Add Circle members",
        )
        self._wait_ui(
            sender_session,
            '[data-acceptance-id="social-circle-member-picker"]',
            "Circle member picker",
        )
        self._select_option(
            sender_session,
            '[data-acceptance-id="social-circle-member-picker"] .pt-select',
            0,
            "Circle member Federation",
        )
        self._set_ui_value(
            sender_session,
            '[data-acceptance-id="social-circle-member-search"]',
            receiver.role,
            "Circle member search",
        )
        self._click_ui(
            sender_session,
            '[data-action-id="social-circle-member-search-run"]',
            "Circle member search submit",
        )
        candidate_selector = (
            '[data-acceptance-id="social-circle-member-candidate"]'
            f'[data-actor-ptid="{receiver.ptid}"]'
        )
        self._wait_ui(
            sender_session,
            candidate_selector,
            "Circle member candidate",
        )
        self._click_ui(
            sender_session,
            candidate_selector,
            "Circle member candidate",
        )
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-circle-members-submit"]',
            "Circle member submit",
        )
        member_selector = (
            '[data-acceptance-id="social-circle-member"]'
            f'[data-actor-ptid="{receiver.ptid}"]'
        )
        self._wait_ui(sender_session, member_selector, "Circle member")
        self._set_ui_value(
            sender_session,
            '[data-acceptance-id="social-circle-name"]',
            renamed_circle,
            "Renamed Circle",
        )
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-circle-save"]',
            "Save Circle",
        )
        self._wait_ui_text(
            sender_session,
            '[data-acceptance-id="social-circle-detail"] .header-title',
            renamed_circle,
            "Renamed Circle heading",
        )

        before = self._mapping(
            sender_session.call_action("moments.private.snapshot"),
            "Private Moment snapshot before publish",
        )
        before_ids = {
            item.get("postId")
            for item in before.get("publish", [])
            if isinstance(item, Mapping) and item.get("postId")
        }
        open_mobile_moments_feed(self, sender_session)
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-composer-open"]',
            "Open Moment composer",
        )
        self._wait_for_value(
            lambda: sender_session.execute_script(
                """
const selector = '[data-acceptance-id="social-audience-select"]';
return [...document.querySelectorAll(selector)].some(node => {
  if (node.closest('[hidden], [inert]')) return false;
  const rect = node.getBoundingClientRect();
  const point = document.elementFromPoint(
    rect.left + rect.width / 2, rect.top + rect.height / 2
  );
  return rect.width > 0 && rect.height > 0 && !!point && node.contains(point);
}) || null;
"""
            ),
            "Audience control is reachable without scrolling the composer",
        )
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-audience-select"]',
            "Audience sheet",
        )
        self._click_ui(
            sender_session,
            '[data-audience-option="CIRCLE"]',
            "Circle audience",
        )
        self._click_ui(
            sender_session,
            (
                '[data-acceptance-id="social-audience-circle"]'
                f'[data-circle-id="{circle_id}"]'
            ),
            "Circle target",
        )
        self._wait_ui_attribute(
            sender_session,
            '[data-acceptance-id="social-composer"]',
            "data-audience-choice",
            "CIRCLE",
            "Circle audience selection",
        )
        private_text = f"mps09-circle-{journey_id}"
        self._set_ui_value(
            sender_session,
            '[data-acceptance-id="social-composer-text"]',
            private_text,
            "Private Moment text",
        )
        self._click_ui(
            sender_session,
            '[data-acceptance-id="social-composer-publish"]',
            "Publish private Moment",
        )
        private_post = self._wait_new_private_post(
            sender_session,
            before_ids,
        )
        private_post_id = self._text(
            private_post.get("postId"),
            "Private Moment post ID",
        )
        state.update({
            "privatePostId": private_post_id,
            "privatePostText": private_text,
            "circleId": circle_id,
        })
        receiver_session.call_action("moments.private.reconcile")
        receiver_read = self._mapping(
            receiver_session.call_action(
                "moments.private.read",
                {"postId": private_post_id},
            ),
            "Receiver private Moment readback",
        )
        if receiver_read.get("state") != "CONTENT_READY":
            raise GateError(
                "Receiver private Moment did not reach CONTENT_READY"
            )
        receiver_session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:moments"},
        )
        self._wait_post_visible(
            receiver_session,
            private_post_id,
            "",
        )
        return {
            "uiAction": f"circle-create-publish:{circle_id}",
            "receiverAssertion": f"private-post:{private_post_id}",
            "supportingObservation": f"circle-member:{receiver.ptid}",
            "circleId": circle_id,
            "privatePostId": private_post_id,
            "receiverState": receiver_read["state"],
        }

    def _run_ios_thread_reaction(
        self,
        session: Any,
        journey_id: str,
        state: Mapping[str, Any],
        *,
        peer_session: Any,
        capture_client: Callable[[Any, str], Mapping[str, Any]],
    ) -> dict[str, Any]:
        post_id = self._text(
            state.get("privatePostId"),
            "MPS-09 private post state",
        )
        for index in range(40):
            # Each private comment consumes recipient endpoint/recovery keys.
            # Let both real runtimes maintain their pools between seed batches.
            if index % 10 == 0:
                for recipient in (session, peer_session):
                    recipient.call_action("moments.private.reconcile")
            # The real policy admits at most 30 comments per author/Post/hour.
            # Both granted actors prepare 20, leaving room for the UI comment.
            author_session = session if index % 2 else peer_session
            author_session.call_action(
                "moments.comment",
                {
                    "postId": post_id,
                    "content": f"MPS09 comment {index}",
                },
            )
        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:moments"},
        )
        self._wait_post_visible(session, post_id, "")
        self._click_ui_for_post(
            session,
            post_id,
            "social-open-comments",
            "Moment thread",
        )
        thread_selector = (
            '[data-acceptance-id="social-moment-thread"]'
            f'[data-post-id="{post_id}"]'
        )
        try:
            self._wait_ui(session, thread_selector, "Moment thread")
        except GateError as error:
            thread_state = self._moment_thread_state(session, post_id)
            navigation = self._mapping(
                session.call_action("navigation.snapshot"),
                "Moment thread navigation",
            )
            raise GateError(
                "Moment thread did not converge "
                f"(momentsPages={thread_state['momentsPages']}, "
                f"cards={thread_state['cards']}, "
                f"actions={thread_state['actions']}, "
                f"threads={thread_state['threads']}, "
                f"primaryRoute={navigation.get('primaryRouteId')}, "
                f"detailCount={len(navigation.get('detailKeys', []))}, "
                f"rootError={thread_state['rootError'] or 'none'})"
            ) from error
        self._wait_ui_attribute(
            session,
            f"{thread_selector} [data-comment-total]",
            "data-comment-visible",
            "10",
            "Default ten comments",
        )
        self._set_ui_value(
            session,
            f'{thread_selector} [data-acceptance-id="social-comment-input"]',
            f"MPS09 UI comment {journey_id}",
            "Inline comment",
        )
        self._click_ui(
            session,
            f'{thread_selector} [data-acceptance-id="social-comment-send"]',
            "Inline comment submit",
        )
        self._wait_ui_text(
            session,
            thread_selector,
            f"MPS09 UI comment {journey_id}",
            "Inline comment readback",
        )
        self._click_ui_for_post(
            session,
            post_id,
            "social-reaction-trigger",
            "Reaction picker",
        )
        self._wait_for_value(
            lambda: session.execute_script(
                "const panel = document.querySelector('.sk-react-picker')?.closest('.pt-overlay');"
                "if (!panel) return false;"
                "const style = getComputedStyle(panel);"
                "if (style.opacity !== '1' || (style.transform !== 'none'"
                " && !new DOMMatrixReadOnly(style.transform).isIdentity)) return false;"
                "for (let node = panel; node; node = node.parentElement) {"
                "getComputedStyle(node).transform;"
                "if (node.getAnimations().some(a => a.playState !== 'finished')) return false;"
                "} return true;",
            ) or None,
            "Reaction picker entrance finished",
        )
        picker_geometry = session.execute_script("""
const picker = document.querySelector('.sk-react-picker');
const panel = picker?.closest('.pt-overlay');
const cells = picker ? Array.from(picker.querySelectorAll('[data-reaction-kind]')) : [];
const boxes = cells.map(cell => { const r = cell.getBoundingClientRect(); return {
  width:r.width, height:r.height, x:r.x, y:r.y, radius:getComputedStyle(cell).borderRadius,
}; });
const p = panel?.getBoundingClientRect();
return { count:cells.length, boxes,
  panel:p ? {left:p.left, right:p.right, top:p.top, bottom:p.bottom} : null,
  columns:new Set(boxes.map(box => Math.round(box.x))).size,
  borderedAncestors: (() => { let n=picker, count=0; while(n) {
    if(parseFloat(getComputedStyle(n).borderTopWidth)>0) count++;
    if(n===panel) break; n=n.parentElement;
  } return count; })() };
""")
        if not (
            isinstance(picker_geometry, Mapping)
            and picker_geometry.get("count") == 16
            and picker_geometry.get("columns") == 4
            and picker_geometry.get("borderedAncestors") == 1
            and all(box["width"] >= 44 and box["height"] >= 44
                    and box["radius"] == "8px" for box in picker_geometry.get("boxes", []))
        ):
            raise GateError(f"Mobile reaction geometry differs from Desktop contract: {picker_geometry}")
        from .social_scroll_boundary import read_geometry, require_reaction_boundary

        picker_geometry["readingViewport"] = read_geometry(session)
        require_reaction_boundary(picker_geometry["panel"], picker_geometry["readingViewport"])
        picker_capture = capture_client(session, "shared-reaction-picker")
        for reaction_kind in range(1, 17):
            self._click_ui(
                session,
                (
                    f'[data-acceptance-id="social-reaction-pick-{reaction_kind}"]'
                ),
                f"Reaction kind {reaction_kind}",
            )
            self._wait_for_value(
                lambda: session.execute_script(
                    "return document.querySelector(arguments[0])?.getAttribute('aria-pressed') === 'true';",
                    f'[data-acceptance-id="social-reaction-pick-{reaction_kind}"]',
                ) or None,
                f"Reaction kind {reaction_kind} selected",
            )
        self._click_ui_for_post(
            session, post_id, "social-reaction-trigger", "Close reaction picker",
        )
        self._wait_ui_absent(session, ".sk-react-picker", "Reaction picker closed")
        from .social_scroll_boundary import observe_long_comments

        boundaries = {}
        for client in (session, peer_session):
            open_mobile_moments_feed(self, client)
            self._wait_post_visible(client, post_id, "")
            thread_state = self._moment_thread_state(client, post_id)
            if not thread_state["threads"]:
                self._click_ui_for_post(client, post_id, "social-open-comments", "Open long comments")
            self._wait_ui(client, thread_selector, "Long comments thread")
            expanded = client.execute_script(
                "const thread=Array.from(document.querySelectorAll(arguments[0]))"
                ".find(n=>!n.closest('[hidden],[inert]')&&n.getClientRects().length);"
                "return Boolean(thread?.querySelector('[data-action-id=\"moment-comments-collapse\"]'));",
                thread_selector,
            )
            if expanded is not True:
                self._click_ui(client,
                    f'{thread_selector} [data-action-id="moment-comments-expand"]',
                    "Expand long comments")
            for _ in range(8):
                def read_count() -> int:
                    return int(client.execute_script(
                        "const thread=Array.from(document.querySelectorAll(arguments[0]))"
                        ".find(n=>!n.closest('[hidden],[inert]')&&n.getClientRects().length);"
                        "return Number(thread?.querySelector('[data-comment-visible]')"
                        "?.getAttribute('data-comment-visible') || 0);",
                        thread_selector,
                    ))
                visible = read_count()
                if isinstance(visible, (int, float)) and visible >= 41:
                    break
                self._click_ui(client,
                    f'{thread_selector} [data-action-id="moment-comments-load-more"]',
                    "Load long comments")
                self._wait_for_value(
                    lambda: read_count() if read_count() > visible else None,
                    "Long comment page readback",
                )
            self._click_ui(client, '[data-action-id="moments.feed.top"]', "Read from feed top")
            client.execute_script("document.activeElement?.blur();")
            self._wait_for_chat_keyboard_dismissal(client)
            client.switch_to_app_webview()
            boundaries[client.client_id] = observe_long_comments(
                client, capture=lambda stage: capture_client(client, stage),
            )
        return {
            "uiAction": f"thread-comment-reactions:{post_id}",
            "receiverAssertion": f"inline-comment-visible:{post_id}",
            "supportingObservation": "comments-default-visible:10",
            "postId": post_id,
            "reactionKinds": list(range(1, 17)),
            "reactionPickerGeometry": picker_geometry,
            "reactionPickerCapture": picker_capture,
            "longCommentBoundaries": boundaries,
        }

    def _run_ios_recovery_lifecycle(
        self,
        session: Any,
        eve: MessagingActor,
        journey: MobileMessagingJourney,
        journey_id: str,
        state: Mapping[str, Any],
    ) -> dict[str, Any]:
        open_mobile_moments_feed(self, session)
        self._click_ui(
            session,
            '[data-acceptance-id="social-composer-open"]',
            "Open composer for recovery",
        )
        draft_text = f"MPS09 recovery draft {journey_id}"
        self._set_ui_value(
            session,
            '[data-acceptance-id="social-composer-text"]',
            draft_text,
            "Recovery draft",
        )
        self._wait_ui_attribute(
            session,
            '[data-acceptance-id="social-composer"]',
            "data-draft-persisted",
            "true",
            "Persisted Recovery draft",
        )
        restart = self._mapping(
            session.call_action("lifecycle.restart"),
            "MPS-09 lifecycle restart",
        )
        if restart != {"requested": True, "scope": "webview"}:
            raise GateError("MPS-09 lifecycle restart was not acknowledged")
        self._click_ui(
            session,
            '[data-acceptance-id="recovery-draft-restore-action"]',
            "Restore persisted Moment draft",
        )
        self._wait_ui_absent(
            session,
            '[data-acceptance-id="recovery-draft-restore"]',
            "Dismiss restored Moment draft prompt",
        )
        open_mobile_moments_feed(self, session)
        self._click_ui(
            session,
            '[data-acceptance-id="social-composer-open"]',
            "Reopen composer after draft restoration",
        )
        self._wait_ui_text(
            session,
            '[data-acceptance-id="social-composer"]',
            draft_text,
            "Restored Moment draft",
        )
        session.call_action(
            "session.logout",
            {"draftDisposition": "discard"},
        )
        self._prepare_actor_identity(session, eve.role)
        journey.authenticate(
            session,
            eve,
            password=ACTOR_PASSWORD,
        )
        scope = self._mapping(
            session.call_action("lifecycle.scope.read"),
            "Eve lifecycle scope",
        )
        if scope.get("activeActorPtid") != eve.ptid:
            raise GateError("Account switch did not activate Eve")
        old_post_id = self._text(
            state.get("privatePostId"),
            "MPS-09 private post state",
        )
        private_snapshot = self._mapping(
            session.call_action("moments.private.snapshot"),
            "Eve private Moment snapshot",
        )
        snapshot_text = json.dumps(private_snapshot, sort_keys=True)
        if old_post_id in snapshot_text or draft_text in snapshot_text:
            raise GateError(
                "Account switch exposed old-scope Social state"
            )
        return {
            "uiAction": "composer-draft-restart-account-switch",
            "receiverAssertion": f"new-scope:{eve.ptid}",
            "supportingObservation": "old-scope-plaintext-absent",
            "activeActorPtid": eve.ptid,
            "draftRestored": True,
        }

    def _run_ios_native_quality(
        self,
        session: Any,
    ) -> dict[str, Any]:
        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:moments"},
        )
        self._wait_ui(
            session,
            '[data-acceptance-id="social-moments-page"]',
            "Moments page for native quality",
        )
        metrics = session.execute_script(
            """
const page = document.querySelector(
  '[data-acceptance-id="social-moments-page"]'
);
const scopes = page?.querySelector('.mobile-moments-scopes .pt-segmented[role="group"]');
const cards = page?.querySelectorAll(
  '[data-acceptance-id="social-moment-card"]'
) || [];
const pageRect = page?.getBoundingClientRect();
const headerRect = page?.querySelector('[data-module-header]')?.getBoundingClientRect();
const firstCardStyle = cards[0] ? getComputedStyle(cards[0]) : null;
return {
  viewportWidth: window.visualViewport?.width || window.innerWidth,
  viewportHeight: window.visualViewport?.height || window.innerHeight,
  tabCount: scopes?.querySelectorAll('button[aria-pressed]').length || 0,
  cardCount: cards.length,
  searchLabelled: Boolean(
    page?.querySelector('[data-action-id="moments.search.open"][aria-label]')
  ),
  circlesLabelled: Boolean(
    scopes?.querySelector('[data-action-id="segment.circles"]')?.textContent.trim()
  ),
  composerLabelled: Boolean(
    page?.querySelector('[data-acceptance-id="social-composer-open"][aria-label]')
  ),
  headerWidth: Number(headerRect?.width || 0),
  pageWidth: Number(pageRect?.width || 0),
  flatFeed: !firstCardStyle || (
    Number.parseFloat(firstCardStyle.borderTopLeftRadius || '0') <= 1
    && firstCardStyle.boxShadow === 'none'
  ),
};
"""
        )
        if (
            not isinstance(metrics, Mapping)
            or int(metrics.get("viewportWidth", 0)) < 320
            or int(metrics.get("viewportHeight", 0)) < 480
            or metrics.get("tabCount") != 2
            or int(metrics.get("cardCount", 101)) > 100
            or metrics.get("searchLabelled") is not True
            or metrics.get("circlesLabelled") is not True
            or metrics.get("composerLabelled") is not True
            or float(metrics.get("headerWidth", 0))
            < float(metrics.get("pageWidth", 0)) - 40
            or metrics.get("flatFeed") is not True
        ):
            raise GateError("MPS-09 native quality metrics are invalid")
        session.switch_to_native()
        native_source = session.get_page_source()
        screenshot = session.screenshot_bytes()
        if not native_source.strip() or len(screenshot) < 1024:
            raise GateError("MPS-09 native accessibility evidence is empty")
        session.switch_to_app_webview()
        return {
            "uiAction": "native-moments-layout-observation",
            "receiverAssertion": "native-ax-and-screenshot-nonempty",
            "supportingObservation": "bounded-feed-card-count",
            "metrics": dict(metrics),
            "nativeAxBytes": len(native_source.encode("utf-8")),
            "screenshotBytes": len(screenshot),
        }

    def _prepare_actor_identity(self, session: Any, role: str) -> dict[str, Any]:
        if self._parent_runtime is not None:
            result = self._parent_runtime.invoke_recovery_dependency(
                "mobile.social.actor-identity", "prepare",
                {"clientId": session.client_id, "sessionId": session.session_id, "role": role},
                timeout_seconds=180,
            )
        else:
            result = self._invoke_identity_from_child(session, role)
        if result != {"prepared": True}:
            raise GateError("Mobile retained Actor Identity was not prepared")
        return {
            "clientId": session.client_id,
            "devicePolicy": "persistent-acceptance",
            "prepared": True,
        }

    def _invoke_identity_from_child(self, session: Any, role: str) -> dict[str, Any]:
        if self.capability_client is None:
            self.capability_client = EphemeralGateClient.from_environment()
        client = self.capability_client
        if client is None:
            raise SimulatorGateBlocked(
                "Mobile retained Actor Identity capability is unavailable",
                "mobile.social.actor-identity",
            )
        result = client.invoke(
            "mobile.social.actor-identity",
            "prepare",
            {
                "clientId": session.client_id,
                "sessionId": session.session_id,
                "role": role,
            },
            timeout_seconds=180,
        )
        return result

    @staticmethod
    def _prepare_private_keys(session: Any) -> dict[str, int | str]:
        return prepare_mobile_backup(session.call_action)

    @staticmethod
    def _wait_ui(
        session: Any,
        selector: str,
        label: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            value = session.execute_script(
                DOM_TARGET + """
const node = uniqueDOMTarget(arguments[0], {action: 'observe'});
if (!node) return null;
return {
  text: node.textContent || '',
  acceptanceId: node.getAttribute('data-acceptance-id') || '',
};
""",
                selector,
            )
            return dict(value) if isinstance(value, Mapping) else None

        return SimulatorSocialGate._wait_for_value(read, label)

    @staticmethod
    def _wait_ui_absent(
        session: Any,
        selector: str,
        label: str,
    ) -> None:
        SimulatorSocialGate._wait_for_value(
            lambda: True
            if session.execute_script(
                "return document.querySelector(arguments[0]) === null;",
                selector,
            ) is True
            else None,
            label,
        )

    @staticmethod
    def _click_ui(
        session: Any,
        selector: str,
        label: str,
    ) -> None:
        def click() -> bool | None:
            value = session.execute_script(
                DOM_TARGET + """
const rootError = document.querySelector('.root-error-screen');
if (rootError) return {
  rootError: rootError.querySelector('.root-error-message')?.textContent || '',
};
const node = uniqueDOMTarget(arguments[0], {action: 'click', allowScroll: true});
if (!node) return null;
node.click();
return true;
""",
                selector,
            )
            if isinstance(value, Mapping) and "rootError" in value:
                raise GateError(
                    f"{label} stopped by Mobile root error: "
                    f"{redact_text(str(value['rootError']))}"
                )
            return True if value is True else None

        try:
            SimulatorSocialGate._wait_for_value(click, label)
        except GateError as error:
            if str(error) != f"{label} did not converge":
                raise
            state = session.execute_script(
                DOM_TARGET + """
const visible = node => Boolean(domTarget(node));
const candidates = Array.from(document.querySelectorAll(arguments[0]));
return {
  documentVisibility: document.visibilityState,
  candidates: candidates.map(node => ({
    visible: visible(node), disabled: Boolean(node.disabled),
    ariaDisabled: node.getAttribute('aria-disabled'),
  })),
  composerInputs: Array.from(document.querySelectorAll('textarea.message-composer-input'))
    .filter(visible).map(node => ({valueLength: node.value.length, disabled: node.disabled})),
  composerTools: Array.from(document.querySelectorAll('[data-action-id="chat.composer.tools"]'))
    .filter(visible).length,
};
""",
                selector,
            )
            raise GateError(
                f"{label} did not converge: {redact_text(json.dumps(state))}"
            ) from error

    @staticmethod
    def _select_radio(
        session: Any,
        control_selector: str,
        selector: str,
        enabled_selector: str,
        label: str,
    ) -> int:
        def selected() -> Mapping[str, object] | None:
            value = session.execute_script(
                """
const input = document.querySelector(arguments[1]);
const enabled = document.querySelector(arguments[2]);
if (!input) return null;
if (input.checked !== true) {
  input.scrollIntoView({block: 'center', inline: 'nearest'});
  input.click();
  return null;
}
// Design-system Buttons stay focusable and expose availability through
// aria-disabled rather than the native disabled attribute (B19).
if (enabled?.getAttribute('aria-disabled') === 'true') return null;
const inputs = Array.from(document.querySelectorAll(
  '[data-acceptance-id="social-search-page"] input[type="radio"]'
));
const index = inputs.indexOf(input);
return index >= 0 ? {index} : null;
""",
                control_selector,
                selector,
                enabled_selector,
            )
            return value if isinstance(value, Mapping) else None

        try:
            result = SimulatorSocialGate._wait_for_value(selected, label)
        except GateError:
            diagnostic = SimulatorSocialGate._radio_convergence_diagnostic(
                session,
                '[data-acceptance-id="social-search-page"]',
                enabled_selector,
            )
            raise GateError(
                f"{label} did not converge: {json.dumps(diagnostic, sort_keys=True)}"
            ) from None
        index = result.get("index") if isinstance(result, Mapping) else None
        if not isinstance(index, int) or isinstance(index, bool) or index < 0:
            raise GateError(f"{label} returned an invalid option index")
        return index

    @staticmethod
    def _radio_convergence_diagnostic(
        session: Any,
        page_selector: str,
        enabled_selector: str,
    ) -> dict[str, Any]:
        try:
            observed = session.execute_script(
                """
const page = document.querySelector(arguments[0]);
const enabled = document.querySelector(arguments[1]);
const radios = Array.from(document.querySelectorAll(
  arguments[0] + ' input[type="radio"]'
)).map((input) => ({
  value: input.value,
  checked: input.checked === true,
  disabled: input.disabled === true,
}));
return {
  pagePresent: page !== null,
  radios,
  enabledPresent: enabled !== null,
  enabledAriaDisabled: enabled
    ? enabled.getAttribute('aria-disabled')
    : null,
  enabledNativeDisabled: enabled ? enabled.disabled : null,
  path: window.location.pathname,
};
""",
                page_selector,
                enabled_selector,
            )
        except DriverError as error:
            return {"diagnosticError": str(error)}
        return observed if isinstance(observed, dict) else {}

    @staticmethod
    def _federation_context_probe(session: Any) -> dict[str, Any]:
        # The Search page reads Federation contexts once on mount, so an empty
        # directory can be either a transient first-read race or a Station-side
        # gap. A fresh gateway read through the product harness distinguishes
        # them: data appearing on a second read proves a client-side timing
        # window, while a persistent empty/error result points at the Station.
        def read_once(label: str) -> dict[str, Any]:
            try:
                observed = session.call_action("federation.context.read")
                federations = (
                    observed.get("federations")
                    if isinstance(observed, Mapping)
                    else None
                )
                return {
                    "probe": label,
                    "ok": True,
                    "count": (
                        len(federations)
                        if isinstance(federations, list)
                        else -1
                    ),
                    "federations": federations,
                }
            except Exception as error:  # defensive: never mask the GateError
                return {
                    "probe": label,
                    "ok": False,
                    "errorType": type(error).__name__,
                    "error": str(error),
                }

        immediate = read_once("immediate")
        time.sleep(3.0)
        delayed = read_once("after3s")
        return {
            "freshReadImmediate": immediate,
            "freshReadAfter3s": delayed,
        }

    @staticmethod
    def _click_ui_for_post(
        session: Any,
        post_id: str,
        acceptance_id: str,
        label: str,
    ) -> None:
        if any(
            character in post_id or character in acceptance_id
            for character in ('"', "\\")
        ):
            raise GateError(f"{label} has an invalid selector identity")
        selector = (
            '[data-acceptance-id="social-moment-card"]'
            f'[data-post-id="{post_id}"] '
            f'[data-acceptance-id="{acceptance_id}"]'
        )

        def click() -> bool | None:
            try:
                element_ref = session.find_element("css selector", selector)
                session.click_element(element_ref)
                return True
            except DriverError:
                return None

        SimulatorSocialGate._wait_for_value(click, label)

    @staticmethod
    def _moment_thread_state(
        session: Any,
        post_id: str,
    ) -> dict[str, int | str]:
        value = session.execute_script(
            """
const postId = arguments[0];
const cards = Array.from(document.querySelectorAll(
  '[data-acceptance-id="social-moment-card"]'
)).filter((node) => node.getAttribute('data-post-id') === postId);
return {
  momentsPages: document.querySelectorAll(
    '[data-acceptance-id="social-moments-page"]'
  ).length,
  cards: cards.length,
  actions: cards.reduce(
    (count, card) => count + card.querySelectorAll(
      '[data-acceptance-id="social-open-comments"]'
    ).length,
    0
  ),
  threads: document.querySelectorAll(
    `[data-acceptance-id="social-moment-thread"][data-post-id="${postId}"]`
  ).length,
  rootError: (
    document.querySelector('[data-acceptance-root-error-stack]')
      ?.textContent || ''
  ).split('\\n')[0].slice(0, 256),
};
""",
            post_id,
        )
        if not isinstance(value, Mapping) or any(
            not isinstance(value.get(key), int)
            or isinstance(value.get(key), bool)
            or int(value[key]) < 0
            for key in ("momentsPages", "cards", "actions", "threads")
        ):
            raise GateError("Moment thread diagnostic is invalid")
        root_error = value.get("rootError")
        if not isinstance(root_error, str):
            raise GateError("Moment thread error diagnostic is invalid")
        return {
            **{
                key: int(value[key])
                for key in ("momentsPages", "cards", "actions", "threads")
            },
            "rootError": redact_text(root_error),
        }

    @staticmethod
    def _set_ui_value(
        session: Any,
        selector: str,
        value: str,
        label: str,
    ) -> None:
        def set_value() -> bool | None:
            changed = session.execute_script(
                """
const node = document.querySelector(arguments[0]);
if (!node) return null;
const value = arguments[1];
const prototype = node.tagName === 'TEXTAREA'
  ? HTMLTextAreaElement.prototype
  : HTMLInputElement.prototype;
const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
if (!setter) return null;
setter.call(node, value);
node.dispatchEvent(new Event('input', {bubbles: true}));
node.dispatchEvent(new Event('change', {bubbles: true}));
return node.value === value;
""",
                selector,
                value,
            )
            return True if changed is True else None

        SimulatorSocialGate._wait_for_value(set_value, label)

    @staticmethod
    def _select_option(
        session: Any,
        selector: str,
        option_index: int,
        label: str,
    ) -> None:
        def select() -> bool | None:
            selected = session.execute_script(
                """
const root = document.querySelector(arguments[0]);
if (!root) return null;
const index = arguments[1];
const trigger = root.querySelector('.pt-select-trigger');
if (trigger && trigger.getAttribute('aria-expanded') !== 'true') {
  trigger.click();
  return null;
}
const dropdowns = Array.from(document.querySelectorAll(
  '.pt-select-options[role="listbox"]'
));
const dropdown = dropdowns.at(-1);
const options = dropdown
  ? Array.from(dropdown.querySelectorAll('.pt-select-option[role="option"]'))
  : [];
const option = options[index];
if (!option) return null;
option.click();
return true;
""",
                selector,
                option_index,
            )
            return True if selected is True else None

        SimulatorSocialGate._wait_for_value(select, label)

    @staticmethod
    def _wait_ui_attribute(
        session: Any,
        selector: str,
        attribute: str,
        expected: str,
        label: str,
    ) -> None:
        SimulatorSocialGate._wait_for_value(
            lambda: True
            if session.execute_script(
                """
const node = Array.from(document.querySelectorAll(arguments[0])).find(
  candidate => !candidate.closest('[hidden], [inert]')
    && candidate.getClientRects().length > 0
    && getComputedStyle(candidate).visibility !== 'hidden'
);
return node?.getAttribute(arguments[1]) || null;
""",
                selector,
                attribute,
            ) == expected
            else None,
            label,
        )

    @staticmethod
    def _wait_ui_attribute_value(
        session: Any,
        selector: str,
        attribute: str,
        label: str,
    ) -> str:
        return str(SimulatorSocialGate._wait_for_value(
            lambda: session.execute_script(
                """
const node = Array.from(document.querySelectorAll(arguments[0])).find(
  candidate => !candidate.closest('[hidden], [inert]')
    && candidate.getClientRects().length > 0
    && getComputedStyle(candidate).visibility !== 'hidden'
);
return node?.getAttribute(arguments[1]) || null;
""",
                selector,
                attribute,
            ),
            label,
        ))

    @staticmethod
    def _wait_ui_text(
        session: Any,
        selector: str,
        expected: str,
        label: str,
    ) -> None:
        SimulatorSocialGate._wait_for_value(
            lambda: True
            if expected in str(session.execute_script(
                """
const node = Array.from(document.querySelectorAll(arguments[0])).find(
  candidate => !candidate.closest('[hidden], [inert]')
    && candidate.getClientRects().length > 0
    && getComputedStyle(candidate).visibility !== 'hidden'
);
return node?.textContent || null;
""",
                selector,
            ) or "")
            else None,
            label,
        )

    @staticmethod
    def _wait_post_visible(
        session: Any,
        post_id: str,
        expected_text: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            value = session.execute_script(
                """
const postId = arguments[0];
const expectedText = arguments[1];
const card = Array.from(document.querySelectorAll(
  '[data-acceptance-id="social-moment-card"]'
)).find((node) => node.getAttribute('data-post-id') === postId
  && !node.closest('[hidden], [inert]') && node.getClientRects().length > 0
  && getComputedStyle(node).visibility !== 'hidden');
if (!card) return null;
const text = card.textContent || '';
if (expectedText && !text.includes(expectedText)) return null;
return {
  postId,
  textVisible: !expectedText || text.includes(expectedText),
  contentKind: card.getAttribute('data-moment-content-kind') || '',
};
""",
                post_id,
                expected_text,
            )
            return dict(value) if isinstance(value, Mapping) else None

        return SimulatorSocialGate._wait_for_value(
            read,
            f"receiver-visible Moment {post_id}",
        )

    @staticmethod
    def _wait_new_private_post(
        session: Any,
        before_ids: set[Any],
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            snapshot = session.call_action("moments.private.snapshot")
            if not isinstance(snapshot, Mapping):
                return None
            publish = snapshot.get("publish")
            if not isinstance(publish, list):
                return None
            return next(
                (
                    dict(item)
                    for item in publish
                    if isinstance(item, Mapping)
                    and item.get("state") == "PUBLISHED"
                    and item.get("postId")
                    and item.get("postId") not in before_ids
                ),
                None,
            )

        return SimulatorSocialGate._wait_for_value(
            read,
            "published private Moment",
        )

    def _run_storage_cache_cleanup_journey(
        self,
        *,
        session: Any,
        journey_id: str,
    ) -> dict[str, Any]:
        fixture_size = 2 * 1024 * 1024
        seeded = self._mapping(
            session.call_action(
                "storage.cache.seed",
                {"sizeBytes": fixture_size},
            ),
            "storage cache fixture",
        )
        if seeded.get("sizeBytes") != fixture_size:
            raise GateError("storage cache fixture size changed")

        draft = session.call_action(
            "reliability.draft.write",
            {
                "kind": "chat",
                "targetId": f"storage-{journey_id}-draft",
                "text": f"storage-{journey_id}-protected-draft",
            },
        )
        identity_before = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity before cache cleanup",
        )
        if not identity_before.get("active"):
            raise GateError("messaging runtime is inactive before cache cleanup")

        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        def click_storage_refresh() -> bool | None:
            clicked = session.execute_script(
                """
const button = document.querySelector('[data-chat-storage-refresh]');
if (!button) return false;
button.click();
return true;
"""
            )
            return True if clicked is True else None

        self._wait_for_value(
            click_storage_refresh,
            "storage refresh action",
        )
        before = self._wait_for_storage_snapshot(
            session,
            lambda value: int(value.get("cacheBytes") or 0) >= fixture_size,
            "seeded Mobile Chat cache measurement",
        )

        session.execute_script(
            """
const button = document.querySelector('[data-chat-storage-clear-cache]');
if (!button) throw new Error('storage clear action missing');
button.click();
return true;
"""
        )
        self._wait_for_storage_snapshot(
            session,
            lambda value: bool(value.get("confirmVisible")),
            "Mobile Chat cache confirmation",
        )
        session.execute_script(
            """
const button = document.querySelector(
  '[data-chat-storage-clear-confirm-apply]'
);
if (!button) throw new Error('storage clear confirmation action missing');
button.click();
return true;
"""
        )
        after = self._wait_for_storage_snapshot(
            session,
            lambda value: value.get("resultState") == "succeeded"
            and int(value.get("releasedBytes") or 0) > 0,
            "Mobile Chat cache cleanup result",
        )

        released_bytes = int(after.get("releasedBytes") or 0)
        if (
            int(after.get("physicalTotalBytes") or 0)
            >= int(before.get("physicalTotalBytes") or 0)
            or int(after.get("cacheBytes") or 0)
            >= int(before.get("cacheBytes") or 0)
        ):
            raise GateError("Mobile Chat cache cleanup did not reclaim physical bytes")

        retained = session.call_action("reliability.draft.read", {})
        require_retained_drafts({"drafts": retained}, (draft,))
        identity_after = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity after cache cleanup",
        )
        if identity_after != identity_before:
            raise GateError("cache cleanup changed the active messaging identity")
        session.call_action(
            "reliability.draft.action",
            {"action": "discard"},
        )
        return {
            "scenario": "storage-cache-cleanup",
            "fixtureBytes": fixture_size,
            "physicalBytesBefore": int(before["physicalTotalBytes"]),
            "physicalBytesAfter": int(after["physicalTotalBytes"]),
            "cacheBytesBefore": int(before["cacheBytes"]),
            "cacheBytesAfter": int(after["cacheBytes"]),
            "releasedBytes": released_bytes,
            "draftPreserved": True,
            "messagingIdentityPreserved": True,
            "confirmationObserved": True,
        }

    def _run_storage_retention_journey(
        self,
        *,
        session: Any,
        journey_id: str,
    ) -> dict[str, Any]:
        fixture_size = 2 * 1024 * 1024
        fixture = self._mapping(
            session.call_action(
                "storage.retention.seed",
                {"oldPlaintextBytes": fixture_size},
            ),
            "storage retention fixture",
        )
        conversation_id = self._required_text(
            fixture,
            "conversationId",
            "storage retention fixture",
        )
        pruned_message_id = self._required_text(
            fixture,
            "prunedMessageId",
            "storage retention fixture",
        )
        protected_message_id = self._required_text(
            fixture,
            "protectedMessageId",
            "storage retention fixture",
        )
        recent_message_id = self._required_text(
            fixture,
            "recentMessageId",
            "storage retention fixture",
        )
        identity_before = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity before retention",
        )
        if not identity_before.get("active"):
            raise GateError("messaging runtime is inactive before retention")

        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = document.querySelector('[data-chat-storage-refresh]');
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "storage refresh action",
        )
        before = self._wait_for_storage_snapshot(
            session,
            lambda value: int(value.get("messageBytes") or 0) >= fixture_size
            and conversation_id in value.get("conversationIds", []),
            "seeded Mobile Chat retention measurement",
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const select = document.querySelector('[data-chat-storage-retention-select]');
if (!select) return false;
select.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
select.click();
return true;
"""
            )
            or None,
            "retention selector",
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const label = document.querySelector(
  '[data-chat-storage-retention-option="30"]'
);
const option = label?.closest('[role="option"], .ant-select-item-option') || label;
if (!option) return false;
option.click();
return true;
"""
            )
            or None,
            "30 day retention option",
        )
        after = self._wait_for_storage_snapshot(
            session,
            lambda value: value.get("retentionPreset") == "4"
            and value.get("retentionResultState") == "succeeded"
            and int(value.get("retentionReleasedBytes") or 0) > 0,
            "completed Mobile Chat retention",
        )
        projection = self._mapping(
            session.call_action(
                "messaging.projection.read",
                {"conversationId": conversation_id},
            ),
            "messaging projection after retention",
        )
        messages_by_conversation = self._mapping(
            projection.get("messages"),
            "retention message projection map",
        )
        messages = messages_by_conversation.get(conversation_id)
        if not isinstance(messages, list):
            raise GateError("retention conversation messages are unavailable")
        message_ids = {
            str(message.get("messageId") or "")
            for message in messages
            if isinstance(message, Mapping)
        }
        if pruned_message_id in message_ids:
            raise GateError("retention left pruned plaintext visible")
        if protected_message_id not in message_ids or recent_message_id not in message_ids:
            raise GateError("retention removed protected or recent message state")

        restart = session.call_action("lifecycle.restart")
        if restart != {"requested": True, "scope": "webview"}:
            raise GateError("retention restart was not acknowledged")
        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        self._wait_for_storage_snapshot(
            session,
            lambda value: value.get("retentionPreset") == "4",
            "restart-stable Mobile Chat retention policy",
        )
        restored_projection = self._mapping(
            session.call_action(
                "messaging.projection.read",
                {"conversationId": conversation_id},
            ),
            "messaging projection after retention restart",
        )
        restored_messages = self._mapping(
            restored_projection.get("messages"),
            "retention restart message projection map",
        ).get(conversation_id)
        if not isinstance(restored_messages, list):
            raise GateError("retention restart messages are unavailable")
        restored_ids = {
            str(message.get("messageId") or "")
            for message in restored_messages
            if isinstance(message, Mapping)
        }
        if pruned_message_id in restored_ids:
            raise GateError("retention-pruned plaintext returned after restart")
        if protected_message_id not in restored_ids or recent_message_id not in restored_ids:
            raise GateError("retention protection changed after restart")
        identity_after = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity after retention",
        )
        if identity_after != identity_before:
            raise GateError("retention changed the active messaging identity")
        return {
            "scenario": "storage-retention",
            "journeyId": journey_id,
            "conversationId": conversation_id,
            "retentionPreset": after["retentionPreset"],
            "physicalBytesBefore": int(before["physicalTotalBytes"]),
            "physicalBytesAfter": int(after["physicalTotalBytes"]),
            "releasedBytes": int(after["retentionReleasedBytes"]),
            "prunedMessageAbsent": True,
            "protectedMessagePreserved": True,
            "recentMessagePreserved": True,
            "restartStable": True,
            "messagingIdentityPreserved": True,
        }

    def _run_storage_conversation_clear_journey(
        self,
        *,
        session: Any,
        journey_id: str,
    ) -> dict[str, Any]:
        fixture_size = 2 * 1024 * 1024
        fixture = self._mapping(
            session.call_action(
                "storage.conversation-clear.seed",
                {"plaintextBytes": fixture_size},
            ),
            "storage conversation clear fixture",
        )
        conversation_id = self._required_text(
            fixture,
            "conversationId",
            "storage conversation clear fixture",
        )
        message_id = self._required_text(
            fixture,
            "messageId",
            "storage conversation clear fixture",
        )
        identity_before = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity before conversation clear",
        )
        if not identity_before.get("active"):
            raise GateError(
                "messaging runtime is inactive before conversation clear"
            )

        session.call_action("messaging.reconcile")
        projection_before = self._mapping(
            session.call_action(
                "messaging.projection.read",
                {"conversationId": conversation_id},
            ),
            "conversation projection before clear",
        )
        messages_before = self._mapping(
            projection_before.get("messages"),
            "conversation message projection before clear",
        ).get(conversation_id)
        if not isinstance(messages_before, list) or not any(
            isinstance(message, Mapping)
            and message.get("messageId") == message_id
            for message in messages_before
        ):
            raise GateError("conversation clear fixture message is not visible")

        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = document.querySelector('[data-chat-storage-refresh]');
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "storage refresh before conversation clear",
        )
        before = self._wait_for_storage_snapshot(
            session,
            lambda value: int(value.get("messageBytes") or 0) >= fixture_size
            and conversation_id in value.get("conversationIds", []),
            "seeded Mobile conversation clear measurement",
        )

        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:chat"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:chat-conversation",
                    "sessionUlid": conversation_id,
                },
            },
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = document.querySelector('[data-chat-actions-open]');
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "conversation actions",
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = document.querySelector(
  '[data-chat-history-action="clear"]'
);
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "conversation clear action",
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = Array.from(document.querySelectorAll(
  '.ant-modal-confirm .ant-btn-primary'
)).find((candidate) => candidate.offsetParent !== null);
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "conversation clear confirmation",
        )
        clear_result = self._wait_for_value(
            lambda: session.execute_script(
                """
const result = document.querySelector(
  '[data-chat-conversation-clear-result="succeeded"]'
);
if (!result) return null;
return {
  releasedBytes: Number(
    result.getAttribute('data-chat-storage-released-bytes') || '0'
  ),
};
"""
            ),
            "conversation clear result",
            timeout_seconds=60,
        )
        released_bytes = int(clear_result.get("releasedBytes") or 0)
        if released_bytes <= 0:
            raise GateError(
                "conversation clear did not report released physical bytes"
            )
        session.execute_script(
            """
const button = Array.from(document.querySelectorAll(
  '.ant-modal-confirm .ant-btn-primary'
)).find((candidate) => candidate.offsetParent !== null);
button?.click();
"""
        )

        session.call_action("messaging.reconcile")
        projection_after = self._mapping(
            session.call_action(
                "messaging.projection.read",
                {"conversationId": conversation_id},
            ),
            "conversation projection after clear",
        )
        messages_after = self._mapping(
            projection_after.get("messages"),
            "conversation message projection after clear",
        ).get(conversation_id)
        if not isinstance(messages_after, list) or messages_after:
            raise GateError("conversation clear left plaintext projections")
        search_after = session.call_action(
            "messaging.search",
            {
                "conversationId": conversation_id,
                "query": "cccccccc",
                "limit": 20,
            },
        )
        if not isinstance(search_after, list) or search_after:
            raise GateError("conversation clear left searchable plaintext")

        restart = session.call_action("lifecycle.restart")
        if restart != {"requested": True, "scope": "webview"}:
            raise GateError("conversation clear restart was not acknowledged")
        session.call_action("messaging.reconcile")
        projection_restarted = self._mapping(
            session.call_action(
                "messaging.projection.read",
                {"conversationId": conversation_id},
            ),
            "conversation projection after clear restart",
        )
        messages_restarted = self._mapping(
            projection_restarted.get("messages"),
            "conversation message projection after clear restart",
        ).get(conversation_id)
        if not isinstance(messages_restarted, list) or messages_restarted:
            raise GateError(
                "conversation clear plaintext returned after restart"
            )

        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = document.querySelector('[data-chat-storage-refresh]');
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "storage refresh after conversation clear",
        )
        after = self._wait_for_storage_snapshot(
            session,
            lambda value: int(value.get("physicalTotalBytes") or 0)
            < int(before.get("physicalTotalBytes") or 0),
            "Mobile conversation clear physical reclamation",
        )
        identity_after = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity after conversation clear",
        )
        if identity_after != identity_before:
            raise GateError(
                "conversation clear changed the active messaging identity"
            )
        return {
            "scenario": "storage-conversation-clear",
            "journeyId": journey_id,
            "conversationId": conversation_id,
            "messageId": message_id,
            "fixtureBytes": fixture_size,
            "physicalBytesBefore": int(before["physicalTotalBytes"]),
            "physicalBytesAfter": int(after["physicalTotalBytes"]),
            "releasedBytes": released_bytes,
            "plaintextAbsent": True,
            "searchEntryAbsent": True,
            "restartStable": True,
            "messagingIdentityPreserved": True,
        }

    def _seed_storage_batch(
        self,
        session: Any,
        count: int = 2,
    ) -> tuple[list[str], list[str]]:
        fixtures = [
            self._mapping(
                session.call_action(
                    "storage.conversation-clear.seed",
                    {"plaintextBytes": 2 * 1024 * 1024},
                ),
                "storage batch clear fixture",
            )
            for _ in range(count)
        ]
        conversation_ids = [
            self._required_text(
                fixture,
                "conversationId",
                "storage batch clear fixture",
            )
            for fixture in fixtures
        ]
        message_ids = [
            self._required_text(
                fixture,
                "messageId",
                "storage batch clear fixture",
            )
            for fixture in fixtures
        ]
        if len(set(conversation_ids)) != count:
            raise GateError("storage batch fixtures are not distinct")
        return conversation_ids, message_ids

    def _refresh_mobile_storage_rows(
        self,
        session: Any,
        conversation_ids: list[str],
    ) -> dict[str, Any]:
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = document.querySelector('[data-chat-storage-refresh]');
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "Mobile storage refresh",
        )
        return self._wait_for_storage_snapshot(
            session,
            lambda value: set(conversation_ids).issubset(
                set(value.get("conversationIds", []))
            ),
            "seeded Mobile storage conversations",
        )

    def _select_mobile_storage_rows(
        self,
        session: Any,
        conversation_ids: list[str],
    ) -> list[str]:
        session.execute_script(
            """
const button = document.querySelector('[data-chat-storage-batch-manage]');
if (!button) throw new Error('batch manage action missing');
button.click();
"""
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
return Boolean(document.querySelector(
  '[data-chat-storage-batch-actions]'
));
"""
            )
            or None,
            "Mobile batch selection controls",
        )
        for conversation_id in conversation_ids:
            selected = session.execute_script(
                """
const row = Array.from(document.querySelectorAll(
  '[data-chat-storage-conversation]'
)).find((candidate) => (
  candidate.getAttribute('data-chat-storage-conversation') === arguments[0]
));
const control = row?.querySelector(
  '[data-chat-storage-conversation-select]'
);
const checkbox = control?.matches('input')
  ? control
  : control?.querySelector('input');
if (!checkbox) return false;
checkbox.click();
return true;
""",
                conversation_id,
            )
            if selected is not True:
                raise GateError(
                    f"storage batch row is not selectable: {conversation_id}"
                )
            self._wait_for_value(
                lambda conversation_id=conversation_id: (
                    session.execute_script(
                        """
const row = Array.from(document.querySelectorAll(
  '[data-chat-storage-conversation]'
)).find((candidate) => (
  candidate.getAttribute('data-chat-storage-conversation') === arguments[0]
));
return row?.getAttribute('data-chat-storage-selected') === 'true';
""",
                        conversation_id,
                    )
                    or None
                ),
                f"selected Mobile storage row {conversation_id}",
            )
        return self._wait_for_value(
            lambda: (
                value
                if (
                    isinstance(
                        value := session.execute_script(
                            """
return Array.from(document.querySelectorAll(
  '[data-chat-storage-selected="true"]'
)).map((row) => (
  row.getAttribute('data-chat-storage-conversation') || ''
));
"""
                        ),
                        list,
                    )
                    and set(value) == set(conversation_ids)
                )
                else None
            ),
            "selected Mobile storage rows",
        )

    def _select_mobile_storage_rows_from_filter(
        self,
        session: Any,
        *,
        filtered_id: str,
        additional_id: str,
        control_id: str,
    ) -> dict[str, Any]:
        session.execute_script(
            """
const button = document.querySelector('[data-chat-storage-batch-manage]');
if (!button) throw new Error('batch manage action missing');
button.click();
"""
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
return Boolean(document.querySelector(
  '[data-chat-storage-batch-actions]'
));
"""
            )
            or None,
            "Mobile batch selection controls",
        )

        def set_search(query: str) -> None:
            updated = session.execute_script(
                """
const marker = document.querySelector('[data-chat-storage-search]');
const input = marker?.matches('input')
  ? marker
  : marker?.querySelector('input');
if (!input) return false;
const setter = Object.getOwnPropertyDescriptor(
  window.HTMLInputElement.prototype,
  'value'
)?.set;
if (!setter) return false;
setter.call(input, arguments[0]);
input.dispatchEvent(new Event('input', { bubbles: true }));
return true;
""",
                query,
            )
            if updated is not True:
                raise GateError("Mobile storage search input is unavailable")

        def selection_state() -> dict[str, Any]:
            return self._mapping(
                session.execute_script(
                    """
const rows = Array.from(document.querySelectorAll(
  '[data-chat-storage-conversation]'
));
const selectedIds = rows
  .filter((row) => (
    row.getAttribute('data-chat-storage-selected') === 'true'
  ))
  .map((row) => (
    row.getAttribute('data-chat-storage-conversation') || ''
  ));
const selected = (conversationId) => rows.some((row) => (
  row.getAttribute('data-chat-storage-conversation') === conversationId
  && row.getAttribute('data-chat-storage-selected') === 'true'
));
return {
  visibleIds: rows.map((row) => (
    row.getAttribute('data-chat-storage-conversation') || ''
  )),
  selectedIds,
  additionalSelected: selected(arguments[0]),
  controlSelected: selected(arguments[1]),
  clearEnabled: !document.querySelector(
    '[data-chat-storage-batch-clear]'
  )?.disabled,
};
""",
                    additional_id,
                    control_id,
                ),
                "Mobile filtered batch selection state",
            )

        set_search(filtered_id)
        filtered = self._wait_for_value(
            lambda: (
                value
                if (
                    (value := selection_state()).get("visibleIds")
                    == [filtered_id]
                    and value.get("selectedIds") == []
                )
                else None
            ),
            "Mobile filtered storage row",
        )
        selected_all = session.execute_script(
            """
const control = document.querySelector(
  '[data-chat-storage-batch-select-all]'
);
const checkbox = control?.matches('input')
  ? control
  : control?.querySelector('input');
if (!checkbox || checkbox.disabled) return false;
checkbox.click();
return true;
"""
        )
        if selected_all is not True:
            raise GateError("Mobile filtered select-all is unavailable")
        filtered_selected = self._wait_for_value(
            lambda: (
                value
                if (
                    (value := selection_state()).get("visibleIds")
                    == [filtered_id]
                    and value.get("selectedIds") == [filtered_id]
                )
                else None
            ),
            "Mobile filtered select-all result",
        )

        set_search("")
        selection_after_clear = self._wait_for_value(
            lambda: (
                value
                if (
                    set(
                        (value := selection_state()).get("visibleIds") or []
                    )
                    == {filtered_id, additional_id, control_id}
                    and value.get("selectedIds") == [filtered_id]
                    and value.get("additionalSelected") is False
                    and value.get("controlSelected") is False
                )
                else None
            ),
            "Mobile filtered-out rows remain unselected",
        )
        selected = session.execute_script(
            """
const row = Array.from(document.querySelectorAll(
  '[data-chat-storage-conversation]'
)).find((candidate) => (
  candidate.getAttribute('data-chat-storage-conversation') === arguments[0]
));
const control = row?.querySelector(
  '[data-chat-storage-conversation-select]'
);
const checkbox = control?.matches('input')
  ? control
  : control?.querySelector('input');
if (!checkbox) return false;
checkbox.click();
return true;
""",
            additional_id,
        )
        if selected is not True:
            raise GateError(
                f"storage batch row is not selectable: {additional_id}"
            )
        final = self._wait_for_value(
            lambda: (
                value
                if (
                    isinstance(value := selection_state(), Mapping)
                    and set(value.get("selectedIds") or [])
                    == {filtered_id, additional_id}
                    and value.get("additionalSelected") is True
                    and value.get("controlSelected") is False
                    and value.get("clearEnabled") is True
                )
                else None
            ),
            "Mobile filtered and explicit batch selection",
        )
        return {
            "query": filtered_id,
            "filteredVisibleIds": filtered.get("visibleIds"),
            "filteredSelectedIds": filtered_selected.get("selectedIds"),
            "selectedAfterQueryClear": selection_after_clear.get(
                "selectedIds"
            ),
            "selectedIds": final.get("selectedIds"),
            "controlConversationId": control_id,
            "controlSelected": final.get("controlSelected"),
        }

    def _require_mobile_message_visible(
        self,
        session: Any,
        *,
        conversation_id: str,
        message_id: str,
        description: str,
    ) -> dict[str, Any]:
        projection = self._mapping(
            session.call_action(
                "messaging.projection.read",
                {"conversationId": conversation_id},
            ),
            description,
        )
        messages = self._mapping(
            projection.get("messages"),
            f"{description} messages",
        ).get(conversation_id)
        message_visible = isinstance(messages, list) and any(
            isinstance(message, Mapping)
            and message.get("messageId") == message_id
            for message in messages
        )
        if not message_visible:
            raise GateError(f"{description} is not preserved")
        return {
            "conversationId": conversation_id,
            "messageId": message_id,
            "messageCount": len(messages),
            "projectionVisible": True,
        }

    def _mobile_batch_confirmation(self, session: Any) -> dict[str, Any]:
        session.execute_script(
            """
const button = document.querySelector('[data-chat-storage-batch-clear]');
if (!button || button.disabled) {
  throw new Error('batch clear action unavailable');
}
button.click();
"""
        )
        return self._mapping(
            self._wait_for_value(
                lambda: session.execute_script(
                    """
const confirmation = document.querySelector(
  '[data-chat-storage-batch-confirm]'
);
const button = confirmation?.querySelector(
  '[data-chat-storage-batch-confirm-apply]'
);
if (!button || button.disabled) return null;
return {
  estimatedBytes: Number(
    confirmation.getAttribute(
      'data-chat-storage-batch-estimated-bytes'
    ) || '0'
  ),
  selectedCount: Number(
    confirmation.getAttribute(
      'data-chat-storage-batch-selected-count'
    ) || '0'
  ),
  scope: confirmation.getAttribute(
    'data-chat-storage-batch-scope'
  ) || '',
  text: confirmation.innerText || '',
};
"""
                ),
                "Mobile batch confirmation",
            ),
            "Mobile batch confirmation",
        )

    @staticmethod
    def _install_mobile_batch_progress_probe(session: Any) -> None:
        session.execute_script(
            """
window.__PT_CHAT_STORAGE_BATCH_PROGRESS__ = [];
window.__PT_CHAT_STORAGE_BATCH_PROGRESS_OBSERVER__?.disconnect();
const record = () => {
  const progress = document.querySelector(
    '[data-chat-storage-batch-progress]'
  );
  if (!progress) return;
  const value = {
    completed: Number(progress.getAttribute(
      'data-chat-storage-batch-completed'
    ) || '0'),
    total: Number(progress.getAttribute(
      'data-chat-storage-batch-total'
    ) || '0'),
    text: progress.innerText || '',
  };
  const values = window.__PT_CHAT_STORAGE_BATCH_PROGRESS__;
  const previous = values[values.length - 1];
  if (!previous
    || previous.completed !== value.completed
    || previous.total !== value.total) {
    values.push(value);
  }
};
const observer = new MutationObserver(record);
observer.observe(document.body, {
  attributes: true,
  childList: true,
  characterData: true,
  subtree: true,
});
window.__PT_CHAT_STORAGE_BATCH_PROGRESS_OBSERVER__ = observer;
record();
"""
        )

    @staticmethod
    def _mobile_batch_progress(session: Any) -> list[dict[str, Any]]:
        value = session.execute_script(
            """
window.__PT_CHAT_STORAGE_BATCH_PROGRESS_OBSERVER__?.disconnect();
return window.__PT_CHAT_STORAGE_BATCH_PROGRESS__ || [];
"""
        )
        return value if isinstance(value, list) else []

    def _wait_mobile_batch_result(
        self,
        session: Any,
        status: str,
    ) -> dict[str, Any]:
        return self._mapping(
            self._wait_for_value(
                lambda: session.execute_script(
                    """
const result = document.querySelector(
  `[data-chat-storage-batch-result="${arguments[0]}"]`
);
if (!result) return null;
return {
  succeeded: Number(
    result.getAttribute('data-chat-storage-batch-succeeded') || '0'
  ),
  failed: Number(
    result.getAttribute('data-chat-storage-batch-failed') || '0'
  ),
  releasedBytes: Number(
    result.getAttribute('data-chat-storage-released-bytes') || '0'
  ),
  retryVisible: Boolean(document.querySelector(
    '[data-chat-storage-batch-retry]'
  )),
  selected: Array.from(document.querySelectorAll(
    '[data-chat-storage-selected="true"]'
  )).map((row) => (
    row.getAttribute('data-chat-storage-conversation') || ''
  )),
};
""",
                    status,
                ),
                f"Mobile batch clear {status} result",
                timeout_seconds=120,
            ),
            f"Mobile batch clear {status} result",
        )

    def _run_storage_batch_clear_journey(
        self,
        *,
        session: Any,
        journey_id: str,
    ) -> dict[str, Any]:
        fixture_size = 2 * 1024 * 1024
        conversation_ids, message_ids = self._seed_storage_batch(
            session,
            count=3,
        )
        selected_conversation_ids = conversation_ids[:2]
        selected_message_ids = message_ids[:2]
        control_conversation_id = conversation_ids[2]
        control_message_id = message_ids[2]

        identity_before = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity before storage batch clear",
        )
        if not identity_before.get("active"):
            raise GateError(
                "messaging runtime is inactive before storage batch clear"
            )
        session.call_action("messaging.reconcile")
        control_before = self._require_mobile_message_visible(
            session,
            conversation_id=control_conversation_id,
            message_id=control_message_id,
            description="unselected Mobile control before batch clear",
        )
        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        before = self._refresh_mobile_storage_rows(session, conversation_ids)
        if int(before.get("messageBytes") or 0) < fixture_size * 3:
            raise GateError("Mobile batch fixture bytes are incomplete")
        session.call_action("storage.batch.scenario", {"delayMs": 400})
        filtered_selection = self._select_mobile_storage_rows_from_filter(
            session,
            filtered_id=selected_conversation_ids[0],
            additional_id=selected_conversation_ids[1],
            control_id=control_conversation_id,
        )
        selected_ids = filtered_selection.get("selectedIds") or []
        estimated_reclaimable_bytes = sum(
            int(before.get("conversationReclaimableBytes", {}).get(
                conversation_id,
                0,
            ))
            for conversation_id in selected_conversation_ids
        )

        confirmation = self._mobile_batch_confirmation(session)
        if (
            estimated_reclaimable_bytes <= 0
            or confirmation.get("estimatedBytes") != estimated_reclaimable_bytes
            or confirmation.get("selectedCount") != 2
            or confirmation.get("scope") != "current-device"
            or not str(confirmation.get("text") or "").strip()
        ):
            raise GateError("Mobile batch clear confirmation is incomplete")
        self._install_mobile_batch_progress_probe(session)
        session.execute_script(
            """
document.querySelector(
  '[data-chat-storage-batch-confirm-apply]'
)?.click();
"""
        )
        batch_result = self._wait_mobile_batch_result(session, "succeeded")
        progress = self._mobile_batch_progress(session)
        if (
            set(selected_ids) != set(selected_conversation_ids)
            or filtered_selection.get("filteredVisibleIds")
            != [selected_conversation_ids[0]]
            or filtered_selection.get("filteredSelectedIds")
            != [selected_conversation_ids[0]]
            or filtered_selection.get("selectedAfterQueryClear")
            != [selected_conversation_ids[0]]
            or filtered_selection.get("controlSelected") is not False
            or batch_result.get("succeeded") != 2
            or batch_result.get("failed") != 0
            or int(batch_result.get("releasedBytes") or 0) <= 0
            or not isinstance(progress, list)
            or not any(
                isinstance(item, Mapping)
                and item.get("total") == 2
                and item.get("completed") in {0, 1}
                and bool(str(item.get("text") or "").strip())
                for item in progress
            )
        ):
            raise GateError("Mobile batch clear result is incomplete")

        partial_ids, partial_message_ids = self._seed_storage_batch(session)
        partial_snapshot = self._refresh_mobile_storage_rows(
            session,
            partial_ids,
        )
        partial_order = [
            conversation_id
            for conversation_id in partial_snapshot.get("conversationIds", [])
            if conversation_id in partial_ids
        ]
        if len(partial_order) != 2:
            raise GateError("Mobile partial-failure batch order is incomplete")
        session.call_action(
            "storage.batch.scenario",
            {
                "delayMs": 400,
                "failureConversationId": partial_order[1],
            },
        )
        self._select_mobile_storage_rows(session, partial_ids)
        partial_confirmation = self._mobile_batch_confirmation(session)
        self._install_mobile_batch_progress_probe(session)
        session.execute_script(
            """
document.querySelector(
  '[data-chat-storage-batch-confirm-apply]'
)?.click();
"""
        )
        partial_result = self._wait_mobile_batch_result(
            session,
            "partial_failure",
        )
        partial_progress = self._mobile_batch_progress(session)
        if (
            partial_confirmation.get("selectedCount") != 2
            or partial_confirmation.get("scope") != "current-device"
            or partial_result.get("succeeded") != 1
            or partial_result.get("failed") != 1
            or partial_result.get("retryVisible") is not True
            or set(partial_result.get("selected") or [])
            != {partial_order[1]}
            or not any(
                isinstance(item, Mapping)
                and item.get("completed") == 1
                and item.get("total") == 2
                for item in partial_progress
            )
        ):
            raise GateError("Mobile batch partial-failure UI is incomplete")
        session.execute_script(
            """
const button = document.querySelector('[data-chat-storage-batch-retry]');
if (!button || button.disabled) {
  throw new Error('batch retry action unavailable');
}
button.click();
"""
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const confirmation = document.querySelector(
  '[data-chat-storage-batch-confirm]'
);
return confirmation?.getAttribute(
  'data-chat-storage-batch-selected-count'
) === '1';
"""
            )
            or None,
            "Mobile failed-only batch retry confirmation",
        )
        session.execute_script(
            """
document.querySelector(
  '[data-chat-storage-batch-confirm-apply]'
)?.click();
"""
        )
        retry_result = self._wait_mobile_batch_result(session, "succeeded")
        if (
            retry_result.get("succeeded") != 1
            or retry_result.get("failed") != 0
        ):
            raise GateError("Mobile failed-only batch retry did not succeed")

        scope_ids, scope_message_ids = self._seed_storage_batch(session)
        scope_snapshot_before = self._refresh_mobile_storage_rows(
            session,
            scope_ids,
        )
        scope_order = [
            conversation_id
            for conversation_id in scope_snapshot_before.get(
                "conversationIds",
                [],
            )
            if conversation_id in scope_ids
        ]
        if len(scope_order) != 2:
            raise GateError("Mobile scope-change batch order is incomplete")
        session.call_action(
            "storage.batch.scenario",
            {
                "delayMs": 400,
                "scopeChangeConversationId": scope_order[1],
            },
        )
        self._select_mobile_storage_rows(session, scope_ids)
        self._mobile_batch_confirmation(session)
        self._install_mobile_batch_progress_probe(session)
        session.execute_script(
            """
document.querySelector(
  '[data-chat-storage-batch-confirm-apply]'
)?.click();
"""
        )
        scope_ui = self._mapping(
            self._wait_for_value(
                lambda: (
                    value
                    if (
                        isinstance(
                            value := session.execute_script(
                                """
return {
  actions: Boolean(document.querySelector(
    '[data-chat-storage-batch-actions]'
  )),
  result: Boolean(document.querySelector(
    '[data-chat-storage-batch-result]'
  )),
  summary: Boolean(document.querySelector(
    '[data-chat-storage-summary]'
  )),
};
"""
                            ),
                            Mapping,
                        )
                        and value == {
                            "actions": False,
                            "result": False,
                            "summary": False,
                        }
                    )
                    else None
                ),
                "Mobile batch scope-change reset",
            ),
            "Mobile batch scope-change reset",
        )
        scope_progress = self._mobile_batch_progress(session)
        scope_completed = max(
            (
                int(item.get("completed") or 0)
                for item in scope_progress
                if isinstance(item, Mapping) and item.get("total") == 2
            ),
            default=0,
        )
        restart_after_scope = session.call_action("lifecycle.restart")
        if restart_after_scope != {"requested": True, "scope": "webview"}:
            raise GateError("Mobile scope recovery restart was not acknowledged")
        session.call_action("messaging.reconcile")
        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        scope_snapshot_after = self._refresh_mobile_storage_rows(
            session,
            [],
        )
        scope_conversation_ids = set(
            scope_snapshot_after.get("conversationIds", [])
        )
        scope_reclaimable_bytes = scope_snapshot_after.get(
            "conversationReclaimableBytes",
            {},
        )
        remaining_scope_ids = [
            conversation_id
            for conversation_id in scope_ids
            if (
                conversation_id in scope_conversation_ids
                and isinstance(scope_reclaimable_bytes, Mapping)
                and int(scope_reclaimable_bytes.get(conversation_id) or 0) > 0
            )
        ]
        if (
            scope_ui != {
                "actions": False,
                "result": False,
                "summary": False,
            }
            or scope_completed not in {0, 1}
            or len(remaining_scope_ids) != 2 - scope_completed
        ):
            raise GateError(
                "Mobile batch scope-change isolation is incomplete: "
                + json.dumps(
                    {
                        "completed": scope_completed,
                        "progress": scope_progress,
                        "remainingConversationIds": remaining_scope_ids,
                        "ui": scope_ui,
                    },
                    sort_keys=True,
                )
            )
        self._select_mobile_storage_rows(session, remaining_scope_ids)
        self._mobile_batch_confirmation(session)
        session.execute_script(
            """
document.querySelector(
  '[data-chat-storage-batch-confirm-apply]'
)?.click();
"""
        )
        scope_cleanup = self._wait_mobile_batch_result(session, "succeeded")
        if scope_cleanup.get("succeeded") != len(remaining_scope_ids):
            raise GateError("Mobile scope-change remainder cleanup is incomplete")

        all_conversation_ids = [
            *selected_conversation_ids,
            *partial_ids,
            *scope_ids,
        ]
        all_message_ids = [
            *selected_message_ids,
            *partial_message_ids,
            *scope_message_ids,
        ]

        for conversation_id in all_conversation_ids:
            projection = self._mapping(
                session.call_action(
                    "messaging.projection.read",
                    {"conversationId": conversation_id},
                ),
                "conversation projection after storage batch clear",
            )
            messages = self._mapping(
                projection.get("messages"),
                "conversation messages after storage batch clear",
            ).get(conversation_id)
            if not isinstance(messages, list) or messages:
                raise GateError("storage batch clear left plaintext projections")
            search = session.call_action(
                "messaging.search",
                {
                    "conversationId": conversation_id,
                    "query": "cccccccc",
                    "limit": 20,
                },
            )
            if not isinstance(search, list) or search:
                raise GateError("storage batch clear left searchable plaintext")

        control_after_clear = self._require_mobile_message_visible(
            session,
            conversation_id=control_conversation_id,
            message_id=control_message_id,
            description="unselected Mobile control after batch clear",
        )
        restart = session.call_action("lifecycle.restart")
        if restart != {"requested": True, "scope": "webview"}:
            raise GateError("storage batch clear restart was not acknowledged")
        session.call_action("messaging.reconcile")
        for conversation_id in all_conversation_ids:
            projection = self._mapping(
                session.call_action(
                    "messaging.projection.read",
                    {"conversationId": conversation_id},
                ),
                "conversation projection after storage batch restart",
            )
            messages = self._mapping(
                projection.get("messages"),
                "conversation messages after storage batch restart",
            ).get(conversation_id)
            if not isinstance(messages, list) or messages:
                raise GateError(
                    "storage batch-cleared plaintext returned after restart"
                )
        control_after_restart = self._require_mobile_message_visible(
            session,
            conversation_id=control_conversation_id,
            message_id=control_message_id,
            description="unselected Mobile control after batch restart",
        )

        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:settings"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:setting",
                    "settingId": "chat-settings",
                },
            },
        )
        self._wait_for_value(
            lambda: session.execute_script(
                """
const button = document.querySelector('[data-chat-storage-refresh]');
if (!button) return false;
button.click();
return true;
"""
            )
            or None,
            "storage refresh after batch clear",
        )
        after = self._wait_for_storage_snapshot(
            session,
            lambda value: int(value.get("physicalTotalBytes") or 0)
            < int(before.get("physicalTotalBytes") or 0),
            "Mobile batch clear physical reclamation",
        )
        identity_after = self._mapping(
            session.call_action("getRealtimeDevice"),
            "messaging identity after storage batch clear",
        )
        if identity_after != identity_before:
            raise GateError(
                "storage batch clear changed the active messaging identity"
            )
        return {
            "scenario": "storage-batch-clear",
            "journeyId": journey_id,
            "conversationIds": all_conversation_ids,
            "messageIds": all_message_ids,
            "fixtureBytes": fixture_size * (
                len(all_conversation_ids) + 1
            ),
            "estimatedReclaimableBytes": estimated_reclaimable_bytes,
            "physicalBytesBefore": int(before["physicalTotalBytes"]),
            "physicalBytesAfter": int(after["physicalTotalBytes"]),
            "releasedBytes": int(batch_result["releasedBytes"]),
            "succeeded": int(batch_result["succeeded"]),
            "failed": int(batch_result["failed"]),
            "confirmation": confirmation,
            "progress": progress,
            "partialFailure": partial_result,
            "partialRetry": retry_result,
            "scopeChange": {
                "completed": scope_completed,
                "progress": scope_progress,
                "remainingConversationIds": remaining_scope_ids,
            },
            "filteredSelection": filtered_selection,
            "unselectedControl": {
                "before": control_before,
                "afterClear": control_after_clear,
                "afterRestart": control_after_restart,
            },
            "unselectedPreserved": True,
            "plaintextAbsent": True,
            "searchEntryAbsent": True,
            "restartStable": True,
            "messagingIdentityPreserved": True,
        }

    @classmethod
    def _wait_for_storage_snapshot(
        cls,
        session: Any,
        predicate: Any,
        description: str,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + 60
        last: dict[str, Any] | None = None
        while time.monotonic() < deadline:
            value = session.execute_script(
                """
const summary = document.querySelector('[data-chat-storage-summary]');
if (!summary) return null;
const categories = {};
for (const item of document.querySelectorAll('[data-chat-storage-category]')) {
  categories[item.getAttribute('data-chat-storage-category')] = Number(
    item.getAttribute('data-chat-storage-category-bytes') || '0'
  );
}
const result = document.querySelector('[data-chat-storage-clear-result]');
const retention = document.querySelector('[data-chat-storage-retention-preset]');
const retentionResult = document.querySelector('[data-chat-storage-retention-result]');
return {
  physicalTotalBytes: Number(
    summary.getAttribute('data-chat-storage-physical-bytes') || '0'
  ),
  measuredAtUnixMs: Number(
    summary.getAttribute('data-chat-storage-measured-at') || '0'
  ),
  messageBytes: Number(categories.message || 0),
  cacheBytes: Number(categories.cache || 0),
  conversationIds: Array.from(document.querySelectorAll(
    '[data-chat-storage-conversation]'
  )).map((item) => item.getAttribute('data-chat-storage-conversation') || ''),
  conversationReclaimableBytes: Object.fromEntries(
    Array.from(document.querySelectorAll(
      '[data-chat-storage-conversation]'
    )).map((item) => [
      item.getAttribute('data-chat-storage-conversation') || '',
      Number(
        item.getAttribute('data-chat-storage-reclaimable-bytes') || '0'
      ),
    ])
  ),
  retentionPreset: retention?.getAttribute('data-chat-storage-retention-preset') || '',
  retentionResultState: retentionResult?.getAttribute(
    'data-chat-storage-retention-result'
  ) || '',
  retentionReleasedBytes: Number(
    retentionResult?.getAttribute('data-chat-storage-retention-released-bytes') || '0'
  ),
  confirmVisible: Boolean(
    document.querySelector('[data-chat-storage-clear-confirm]')
  ),
  resultState: result?.getAttribute('data-chat-storage-clear-result') || '',
  releasedBytes: Number(
    result?.getAttribute('data-chat-storage-released-bytes') || '0'
  ),
};
"""
            )
            if isinstance(value, Mapping):
                last = dict(value)
                if predicate(last):
                    return last
            time.sleep(0.25)
        raise GateError(
            f"timed out waiting for {description}: {redact_text(str(last))}"
        )

    def _run_contact_preferences_and_clipboard(
        self,
        *,
        sender_session: Any,
        receiver_session: Any,
        sender: MessagingActor,
        receiver: MessagingActor,
        journey: MobileMessagingJourney,
        journey_id: str,
        expected_build_identity: Mapping[str, Any],
    ) -> dict[str, Any]:
        sender_session.call_action(
            "navigation.apply", {"kind": "primary", "routeId": "tab:settings"}
        )
        self._click_ui(
            sender_session, '[data-action-id="me.credentials"]',
            "Open public account credentials",
        )
        clipboard: dict[str, Any] = {}
        for field in ("username", "ptid"):
            expected = self._wait_for_value(
                lambda: sender_session.execute_script(
                    "return document.querySelector(arguments[0])?.textContent || null;",
                    f'[data-credential="{field}"] code',
                ),
                f"Public credential {field}",
            )
            if field == "ptid" and expected != sender.ptid:
                raise GateError("Credential detail changed the authenticated PTID")
            self._click_ui(
                sender_session,
                f'[data-action-id="settings.credentials.copy-{field}"]',
                f"Copy {field} through the native clipboard owner",
            )

            def copied() -> dict[str, Any] | None:
                observed = subprocess.run(
                    ["xcrun", "simctl", "pbpaste", sender_session.device.identifier],
                    check=False, capture_output=True, timeout=15,
                )
                if observed.returncode != 0:
                    raise GateError("Native simulator pasteboard could not be read")
                actual = observed.stdout.decode("utf-8")
                return {
                    "sha256": hashlib.sha256(observed.stdout).hexdigest(),
                    "nativePasteboardMatched": True,
                } if actual == expected else None

            clipboard[field] = self._wait_for_value(
                copied, f"Native pasteboard readback for {field}"
            )

        def open_contact(session: Any, actor_ptid: str) -> None:
            session.call_action(
                "navigation.apply", {"kind": "primary", "routeId": "tab:chat"}
            )
            self._click_ui(
                session, '[data-message-pane-target="contacts"]',
                "Select Contacts within Messages",
            )
            self._click_ui(
                session, f'[data-action-id="contacts.open.{actor_ptid}"]',
                "Open the real contact profile",
            )

        open_contact(sender_session, receiver.ptid)
        self._click_ui(
            sender_session, '[data-action-id="contact-profile-remark"]',
            "Open local contact remark",
        )
        nickname = f"Local friend {journey_id}"
        note = f"Device note {journey_id}"
        self._set_ui_value(
            sender_session, '[data-product-surface="contacts.remark"] input',
            nickname, "Enter local contact nickname",
        )
        self._set_ui_value(
            sender_session, '[data-product-surface="contacts.remark"] textarea',
            note, "Enter local contact note",
        )
        self._click_ui(
            sender_session, '[data-action-id="contact-remark-save"]',
            "Save contact preferences through their production owner",
        )
        self._wait_ui_absent(
            sender_session, '[data-product-surface="contacts.remark"]',
            "Committed contact remark",
        )
        restart = self._restart_ios_application(sender_session, force_kill=False)
        self._require_runtime_graph_ready(sender_session, "Contact preference native restart")
        identity = self._verify_build_identity(
            sender_session, expected_build_identity, "Contact preference restart build"
        )
        journey.wait_for_authenticated_runtime(sender_session, sender)
        self._draft_restoration(sender_session).restore_visible()
        open_contact(sender_session, receiver.ptid)
        profile = self._wait_for_value(
            lambda: sender_session.execute_script(
                """
const root = document.querySelector('[data-product-surface="contacts.profile"]');
return root?.textContent.includes(arguments[0]) && root.textContent.includes(arguments[1])
  ? {nicknameVisible: true, noteVisible: true} : null;
""", nickname, note,
            ), "Contact nickname and note after native restart",
        )
        sender_session.call_action(
            "navigation.apply", {"kind": "primary", "routeId": "tab:chat"}
        )
        self._click_ui(sender_session, '[data-message-pane-target="chats"]', "Return to Chats")
        chat = self._wait_for_value(
            lambda: sender_session.execute_script(
                "return document.querySelector('[data-product-surface=\"chat.list\"]')?.textContent.includes(arguments[0]) ? {nicknameVisible: true} : null;",
                nickname,
            ), "Chat list uses the same local contact nickname",
        )
        open_contact(receiver_session, sender.ptid)
        peer = receiver_session.execute_script(
            """
const root = document.querySelector('[data-product-surface="contacts.profile"]');
return root ? {localPreferenceAbsent: !root.textContent.includes(arguments[0])
  && !root.textContent.includes(arguments[1])} : null;
""", nickname, note,
        )
        if not isinstance(peer, Mapping) or peer.get("localPreferenceAbsent") is not True:
            raise GateError("Device-local contact preferences leaked to the peer")
        return {
            "clipboard": clipboard, "nativeRestart": restart, "buildIdentity": identity,
            "contactReadback": profile, "chatReadback": chat, "peerIsolation": dict(peer),
        }

    def _open_native_profile_picker(self, session: Any, field: str) -> None:
        hero = 'avatar' if field == 'avatar' else 'cover'
        point = self._wait_for_value(
            lambda: session.execute_script(
                DOM_TARGET + """
const viewport = window.visualViewport;
if (viewport && (viewport.scale !== 1 || viewport.offsetTop || viewport.offsetLeft)) return null;
const target = uniqueDOMTarget(arguments[0], {action: 'click', allowScroll: true});
const hit = domTarget(target, {action: 'click'});
return hit ? {x: hit.x, y: hit.y} : null;
""",
                f'[data-product-surface="settings.summary"] [data-hero-{hero}]',
            ),
            f"Visible {field} edit gesture target",
        )
        session.switch_to_native()
        try:
            session.execute_script("mobile: touchAndHold", {**point, "duration": 0.75})
        finally:
            session.switch_to_app_webview()
        self._click_ui(
            session, f'[data-action-id="settings.profile.change-{field}"]',
            f"Open the revealed native {field} photo picker",
        )

    def _run_native_profile_images(
        self, *, artifacts: ArtifactSession, session: Any, actor: MessagingActor,
        journey: MobileMessagingJourney, expected_build_identity: Mapping[str, Any],
    ) -> dict[str, Any]:
        if session.platform != "ios":
            raise GateError("Profile image selection requires the owned iOS Simulator")
        original = self._mapping(session.call_action("settings.profile.read"), "Original image profile")
        seed = REPO_ROOT / "apps/mobile/src-tauri/icons/icon.png"
        seeded = subprocess.run(
            ["xcrun", "simctl", "addmedia", session.device.identifier, str(seed)],
            capture_output=True, text=True, timeout=30, check=False,
        )
        if seeded.returncode != 0:
            raise GateError("Could not seed the owned Simulator's photo library")
        images: dict[str, Any] = {}
        failure: Exception | None = None
        try:
            session.call_action("navigation.apply", {"kind": "primary", "routeId": "tab:settings"})
            self._draft_restoration(session).restore_visible()
            for field in ("avatar", "header"):
                selector = f'[data-action-id="settings.profile.change-{field}"]'
                before = self._mapping(session.call_action("settings.profile.read"), "Image profile before edit")
                journey._wait_for_mobile_write_admission(
                    session, f"Native profile {field} picker", force_reconcile=True,
                )
                self._open_native_profile_picker(session, field)
                session.switch_to_native()
                self._wait_for_value(
                    lambda: self._find_native_photo_cancel(session),
                    "Native photo picker cancel control",
                )
                native_ax = artifacts.write_bytes(
                    f"mobile-simulator-social/chat-contacts/{field}/picker.xml",
                    session.get_page_source().encode("utf-8"), media_type="application/xml",
                    role=f"mobile-profile-image-picker/{field}",
                )
                native_image = artifacts.write_bytes(
                    f"mobile-simulator-social/chat-contacts/{field}/picker.png",
                    session.screenshot_bytes(), media_type="image/png",
                    role=f"mobile-profile-image-picker-screenshot/{field}",
                )
                cancel = self._wait_for_value(
                    lambda: self._find_native_photo_cancel(session),
                    "Cancel the presented native profile photo picker",
                )
                session.click_element(cancel)
                self._wait_for_value(
                    lambda: True if self._find_native_photo_cancel(session) is None else None,
                    "Native profile photo picker closes after cancellation",
                )
                session.switch_to_app_webview()
                self._draft_restoration(session).restore_visible()
                self._wait_ui_absent(session, selector, "Cancelled image edit returns idle")
                cancelled = self._mapping(session.call_action("settings.profile.read"), "Cancelled image readback")
                if cancelled.get(field) != before.get(field):
                    raise GateError("Cancelling the native picker changed the profile image")
                journey._wait_for_mobile_write_admission(
                    session, f"Native profile {field} selection", force_reconcile=True,
                )
                self._open_native_profile_picker(session, field)
                session.switch_to_native()
                selection = self._select_native_photo(session, confirm_selection=False)
                session.switch_to_app_webview()
                self._draft_restoration(session).restore_visible()

                def committed() -> dict[str, Any] | None:
                    value = self._mapping(session.call_action("settings.profile.read"), "Image owner readback")
                    revision = value.get("profileRevision", "0")
                    return value if value.get(field) and int(revision) > int(before.get("profileRevision", "0")) else None

                saved = self._wait_for_value(committed, f"Authoritative {field} image commit")
                self._wait_for_value(
                    lambda: session.execute_script(
                        """
const image = document.querySelector(arguments[0]);
return image?.complete && image.naturalWidth > 0 ? {imageDecoded: true} : null;
""", '[data-hero-avatar] img' if field == "avatar" else '[data-hero-cover] img',
                    ), f"Committed {field} decodes in Me",
                )
                images[field] = {
                    "cancelPreservedProfile": True,
                    "nativeSelection": selection,
                    "committedRevision": saved["profileRevision"],
                    "assetUrlSha256": hashlib.sha256(saved[field].encode("utf-8")).hexdigest(),
                    "nativeAccessibility": native_ax.to_dict(),
                    "nativeScreenshot": native_image.to_dict(),
                }
            saved = self._mapping(session.call_action("settings.profile.read"), "Saved image profile")
            restart = self._restart_ios_application(session, force_kill=False)
            self._require_runtime_graph_ready(session, "Image edit native restart")
            identity = self._verify_build_identity(session, expected_build_identity, "Image edit restart build")
            journey.wait_for_authenticated_runtime(session, actor)
            self._draft_restoration(session).restore_visible()
            readback = self._mapping(session.call_action("settings.profile.read"), "Images after native restart")
            if any(readback.get(field) != saved.get(field) for field in images):
                raise GateError("Profile image edits did not survive native restart")
            return {
                "images": images, "nativeRestart": restart, "buildIdentity": identity,
                "restartReadbackMatched": True, "fixturePickerResultInjected": False,
            }
        except Exception as error:
            failure = error
            raise
        finally:
            try:
                session.switch_to_app_webview()
                restored = self._mapping(
                    session.call_action("settings.profile.update", {
                        "avatar": original.get("avatar", ""), "header": original.get("header", ""),
                    }), "Restore original profile images",
                )
                profile = self._mapping(restored.get("profile"), "Restored original image profile")
                if any(profile.get(field) != original.get(field) for field in ("avatar", "header")):
                    raise GateError("Original profile image restoration did not converge")
            except Exception as restore_error:
                if failure is not None:
                    raise GateError(
                        f"{redact_text(str(failure))}; original profile image restoration "
                        f"also failed: {redact_text(str(restore_error))}"
                    ) from failure
                raise

    def _run_recovery_journey(
        self,
        *,
        artifacts: ArtifactSession,
        sender_session: Any,
        receiver_session: Any,
        sender: MessagingActor,
        receiver: MessagingActor,
        journey: MobileMessagingJourney,
        journey_id: str,
        expected_build_identity: Mapping[str, Any],
        source_spec: Any,
        resources: Mapping[str, Any],
        server_url: str,
    ) -> dict[str, Any]:
        initial_device = self._wait_for_enrolled_device(
            sender_session,
            sender,
            "initial recovery device enrollment",
        )
        initial_receiver_device = self._wait_for_enrolled_device(
            receiver_session,
            receiver,
            "initial recovery receiver device enrollment",
        )
        moment_draft = sender_session.call_action(
            "reliability.draft.write",
            {
                "kind": "moment",
                "targetId": f"recovery-{journey_id}-moment",
                "text": f"recovery-{journey_id}-moment-draft",
                "audienceKind": 1,
            },
        )

        sender_session.call_action(
            "reliability.fixture.configure",
            {"mode": "lose-dispatch-response-and-readback"},
        )
        try:
            submission = self._mapping(
                sender_session.call_action(
                    "reliability.friendRequest.submit",
                    {
                        "receiverPtid": receiver.ptid,
                        "receiverHomeStationPeerId": (
                            receiver.station_peer_id
                        ),
                        "federationId": sender.federation_id,
                        "message": f"recovery-{journey_id}",
                    },
                ),
                "recovery submission",
            )
            command = self._mapping(
                submission.get("command"),
                "recovery command",
            )
            command_id = self._text(
                command.get("commandId"),
                "recovery command ID",
            )
            request_id = self._text(
                command.get("requestId"),
                "recovery request ID",
            )
            payload_sha256 = self._sha256(
                command.get("payloadSha256"),
                "recovery payload digest",
            )
            if command.get("state") not in {
                "unknown-outcome",
                "reconciling",
            }:
                raise GateError(
                    "response-loss fixture did not preserve unknown outcome"
                )
            unresolved = self._reliability_snapshot(
                sender_session.call_action("reliability.snapshot"),
                "unresolved recovery snapshot",
            )
            self._require_command(
                unresolved,
                command_id,
                payload_sha256,
                {"unknown-outcome", "reconciling"},
            )
            normal_restart = self._restart_ios_application(
                sender_session,
                force_kill=False,
            )
            normal_restart_readiness = self._require_runtime_graph_ready(
                sender_session,
                "normal process restart",
            )
            normal_restart_build_identity = self._verify_build_identity(
                sender_session,
                expected_build_identity,
                "normal process restart build identity",
            )
            journey.wait_for_authenticated_runtime(
                sender_session,
                sender,
            )
            self._wait_for_enrolled_device(
                sender_session,
                sender,
                "normal restart device enrollment",
            )
            restored_unresolved = self._wait_for_reliability_snapshot(
                sender_session,
                "unresolved recovery snapshot after normal process restart",
            )
            require_retained_drafts(restored_unresolved, (moment_draft,))
            restored_command = next(
                (
                    item
                    for item in restored_unresolved["commands"]
                    if isinstance(item, Mapping)
                    and item.get("commandId") == command_id
                ),
                None,
            )
            if restored_command is None:
                command_recovery_mode = "automatic"
                recovery_ui = {"automaticRecovery": True}
            else:
                self._require_command(
                    restored_unresolved,
                    command_id,
                    payload_sha256,
                    {"unknown-outcome", "reconciling"},
                )
                command_recovery_mode = "manual"
                recovery_ui = self._wait_for_recovery_kind(
                    sender_session,
                    "command-recovery",
                )
        finally:
            sender_session.call_action(
                "reliability.fixture.configure",
                {"mode": "none"},
            )

        reconciled = self._mapping(
            sender_session.call_action("reliability.reconcile"),
            "recovery reconcile",
        )
        commands = reconciled.get("commands")
        applied_checkpoints = reconciled.get("appliedCheckpoints")
        if not isinstance(commands, list) or not isinstance(
            applied_checkpoints,
            int,
        ):
            raise GateError("recovery reconciliation result is incomplete")
        if command_recovery_mode == "manual" and (
            not any(
                isinstance(item, Mapping)
                and item.get("commandId") == command_id
                and item.get("payloadSha256") == payload_sha256
                and item.get("checkpointReady") is True
                for item in commands
            )
            or applied_checkpoints < 1
        ):
            raise GateError("recovery checkpoint was not applied")
        relationship = self._wait_for_friend_request(
            receiver_session,
            request_id=request_id,
            sender_ptid=sender.ptid,
            receiver_ptid=receiver.ptid,
        )
        receiver_session.call_action(
            "social.request.accept",
            {"requestId": request_id},
        )
        self._wait_for_accepted_relationship(
            sender_session,
            request_id=request_id,
            sender_ptid=sender.ptid,
            receiver_ptid=receiver.ptid,
        )
        normal_restart_write_admission = self._wait_for_write_admission(
            sender_session,
            "normal process restart write admission",
        )
        normal_restart_draft_decision = self._draft_restoration(sender_session).restore(
            (moment_draft,),
        )
        conversation = self._mapping(
            sender_session.call_action(
                "social.contact.open",
                {
                    "peerPtid": receiver.ptid,
                    "federationId": sender.federation_id,
                },
            ),
            "recovery Direct conversation",
        )
        conversation_id = self._text(
            conversation.get("conversationId"),
            "recovery Direct conversation ID",
        )
        journey.wait_for_conversation(
            sender_session,
            conversation_id,
            kind=1,
        )
        journey.wait_for_conversation(
            receiver_session,
            conversation_id,
            kind=1,
        )

        baseline_text = f"recovery-history-{journey_id}"
        baseline_submission = self._mapping(
            sender_session.call_action(
                "messaging.send",
                {
                    "conversationId": conversation_id,
                    "plaintext": baseline_text,
                },
            ),
            "recovery baseline message",
        )
        baseline_message_id = self._text(
            baseline_submission.get("messageId"),
            "recovery baseline message ID",
        )
        journey.wait_for_message(
            receiver_session,
            conversation_id,
            baseline_message_id,
            lambda message: message.get("plaintext") == baseline_text,
            "recovery baseline receiver delivery",
        )

        self._open_chat_conversation(sender_session, conversation_id)
        chat_draft_text = f"recovery-composer-{journey_id}"
        self._write_chat_composer_draft(
            sender_session,
            chat_draft_text,
        )
        media_sources = self._select_recovery_media_files(sender_session, journey_id)
        initial_media = self._wait_for_composer_media(
            sender_session, media_sources, play_preview=True,
        )
        media_fixture_preparation = self._clear_previous_recovery_media(
            sender_session, conversation_id, media_sources,
        )
        chat_drafts = self._wait_for_value(
            lambda: self._read_chat_drafts(
                sender_session,
                conversation_id,
            ),
            "persisted Chat composer draft",
        )
        chat_draft = chat_drafts[0]

        forced_restart = self._restart_ios_application(
            sender_session,
            force_kill=True,
        )
        forced_restart_readiness = self._require_runtime_graph_ready(
            sender_session,
            "SIGKILL process restart",
        )
        forced_restart_build_identity = self._verify_build_identity(
            sender_session,
            expected_build_identity,
            "SIGKILL process restart build identity",
        )
        journey.wait_for_authenticated_runtime(
            sender_session,
            sender,
        )
        self._wait_for_enrolled_device(
            sender_session,
            sender,
            "SIGKILL device enrollment",
        )
        forced_restart_write_admission = self._wait_for_write_admission(
            sender_session,
            "SIGKILL write admission",
        )
        self._open_chat_conversation(sender_session, conversation_id)
        forced_restart_ui = self._wait_for_chat_ui_state(
            sender_session,
            message_id=baseline_message_id,
            message_text=baseline_text,
            draft_text=chat_draft_text,
            label="Chat UI after SIGKILL",
        )
        forced_restart_snapshot = self._wait_for_reliability_snapshot(
            sender_session,
            "reliability snapshot after SIGKILL",
        )
        require_retained_drafts(
            forced_restart_snapshot,
            (chat_draft, moment_draft),
        )
        forced_restart_draft_decision = self._draft_restoration(sender_session).restore(
            (chat_draft, moment_draft),
        )
        forced_restart_media = self._wait_for_composer_media(
            sender_session, media_sources, play_preview=True,
        )

        route_renewal = self._await_route_attestation_renewal(
            sender_session,
            keepalive_session=receiver_session,
            keepalive_actor=receiver,
        )
        outage_ui: dict[str, Any] = {}

        def observe_outage() -> None:
            try:
                sender_session.call_action("messaging.reconcile")
            except DriverError:
                pass
            outage_ui.update(
                self._wait_for_route_retry_surface(sender_session)
            )

        station_restart = self._restart_source_bound_station(
            during_outage=observe_outage,
        )
        retry_element = self._find_route_retry_after_outage(sender_session)
        if retry_element is not None:
            sender_session.click_element(retry_element)
        journey.wait_for_authenticated_runtime(
            sender_session,
            sender,
        )
        self._wait_for_enrolled_device(
            sender_session,
            sender,
            "Station restart device enrollment",
        )
        station_restart_write_admission = self._wait_for_write_admission(
            sender_session,
            "Station restart write admission",
        )
        self._open_chat_conversation(sender_session, conversation_id)
        station_restart_ui = self._wait_for_chat_ui_state(
            sender_session,
            message_id=baseline_message_id,
            message_text=baseline_text,
            draft_text=chat_draft_text,
            label="Chat UI after Station restart",
        )
        station_restart_media = self._wait_for_composer_media(
            sender_session, media_sources, play_preview=True,
        )
        station_restart_snapshot = self._wait_for_reliability_snapshot(
            sender_session,
            "reliability snapshot after Station restart",
        )
        require_retained_drafts(
            station_restart_snapshot,
            (chat_draft, moment_draft),
        )

        recovered_text = f"recovery-receiver-{journey_id}"
        recovered_submission = self._mapping(
            sender_session.call_action(
                "messaging.send",
                {
                    "conversationId": conversation_id,
                    "plaintext": recovered_text,
                },
            ),
            "post-recovery message",
        )
        recovered_message_id = self._text(
            recovered_submission.get("messageId"),
            "post-recovery message ID",
        )
        receiver_message, receiver_elapsed_ms = journey.wait_for_message(
            receiver_session,
            conversation_id,
            recovered_message_id,
            lambda message: message.get("plaintext") == recovered_text,
            "post-recovery receiver delivery",
        )

        journey._wait_for_mobile_write_admission(
            sender_session, sender.client_id, force_reconcile=True,
        )
        self._click_ui(
            sender_session, '[data-action-id="chat.send-message"]',
            "Send restored media draft through the real composer",
        )

        def received_media() -> Mapping[str, Any] | None:
            receiver_session.call_action("messaging.reconcile")
            projection = self._mapping(
                receiver_session.call_action("messaging.projection.read", {}),
                "Restored media receiver projection",
            )
            rows = projection.get("messages", {}).get(conversation_id, [])
            matching = [
                row for row in rows if isinstance(row, Mapping)
                and row.get("plaintext") == chat_draft_text
                and sorted(
                    item.get("filename", "") for item in row.get("attachments", [])
                    if isinstance(item, Mapping)
                ) == sorted(source["filename"] for source in media_sources)
            ]
            if len(matching) > 1:
                raise GateError("Restored composer sent the same draft more than once")
            return matching[0] if matching else None

        media_message = self._wait_for_value(received_media, "Restored media receiver delivery")
        media_message_id = self._text(media_message.get("messageId"), "Restored media message ID")
        received_sources = media_message.get("attachments", [])
        for source in media_sources:
            received = next(
                item for item in received_sources
                if isinstance(item, Mapping) and item.get("filename") == source["filename"]
            )
            if received.get("mimeType") != source["mimeType"]:
                raise GateError("Restored media delivery changed private MIME metadata")
            attachment_id = self._text(received.get("attachmentId"), "Restored media attachment ID")
            self._wait_for_value(
                lambda: True if journey._attachment_available(receiver_session, attachment_id) else None,
                "Receiver opens restored media bytes",
            )
        self._wait_for_value(
            lambda: sender_session.execute_script(
                """
const input = Array.from(document.querySelectorAll('textarea.message-composer-input'))
  .find(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
return input && input.value === '' && !input.closest('[data-navigation-frame]').querySelector('[data-attachment-draft-id]')
  ? {textCleared: true, mediaCleared: true} : null;
"""
            ), "Composer clears only after adopted media submission",
        )

        self._open_chat_conversation(receiver_session, conversation_id)
        recorded_voice = self._run_recorded_voice(
            artifacts=artifacts,
            sender_session=sender_session, receiver_session=receiver_session,
            conversation_id=conversation_id, journey_id=journey_id, journey=journey,
        )
        discarded = self._reliability_snapshot(
            sender_session.call_action(
                "reliability.draft.action",
                {"action": "discard"},
            ),
            "discarded draft snapshot",
        )
        if discarded["drafts"]:
            raise GateError("recovery draft discard did not remove all rows")
        archive = self._run_recovery_archive_tail(
            artifacts=artifacts, sender_session=sender_session,
            receiver_session=receiver_session, sender=sender, receiver=receiver,
            journey=journey, journey_id=journey_id, conversation_id=conversation_id,
            source_spec=source_spec, resources=resources, server_url=server_url,
            expected_build_identity=expected_build_identity,
        )
        return {
            "scenario": "recovery",
            "commandId": command_id,
            "requestId": request_id,
            "payloadSha256": payload_sha256,
            "checkpointApplied": True,
            "commandRecoveryMode": command_recovery_mode,
            "receiverReadback": relationship,
            "conversationId": conversation_id,
            "baselineMessageId": baseline_message_id,
            "postRecoveryMessageId": recovered_message_id,
            "postRecoveryReceiverReadback": receiver_message,
            "postRecoveryReceiverElapsedMs": receiver_elapsed_ms,
            "initialDevice": initial_device,
            "initialReceiverDevice": initial_receiver_device,
            "normalProcessRestart": normal_restart,
            "normalProcessRestartReadiness": normal_restart_readiness,
            "normalProcessRestartWriteAdmission": (
                normal_restart_write_admission
            ),
            "normalProcessRestartDraftDecision": normal_restart_draft_decision,
            "normalProcessRestartBuildIdentity": (
                normal_restart_build_identity
            ),
            "forcedProcessRestart": forced_restart,
            "forcedProcessRestartReadiness": forced_restart_readiness,
            "forcedProcessRestartWriteAdmission": (
                forced_restart_write_admission
            ),
            "forcedProcessRestartDraftDecision": forced_restart_draft_decision,
            "forcedProcessRestartBuildIdentity": (
                forced_restart_build_identity
            ),
            "forcedProcessRestartUi": forced_restart_ui,
            "routeAttestationRenewal": route_renewal,
            "stationOutageUi": outage_ui,
            "stationRestart": station_restart,
            "stationRestartWriteAdmission": station_restart_write_admission,
            "stationRestartUi": station_restart_ui,
            "draftRestartReadback": True,
            "historyRestartReadback": True,
            "mediaDraftRecovery": {
                "fixturePreparation": media_fixture_preparation,
                "initialComposer": initial_media,
                "forcedRestartComposer": forced_restart_media,
                "stationRestartComposer": station_restart_media,
                "messageId": media_message_id,
                "receiverReadback": media_message,
                "nativePickerClaimed": False,
            },
            "recordedVoice": recorded_voice,
            "draftDiscarded": True,
            "recoveryProjection": recovery_ui,
            "archiveRecovery": archive,
        }

    def _run_recovery_archive_tail(
        self, *, artifacts: ArtifactSession, sender_session: Any, receiver_session: Any,
        sender: MessagingActor, receiver: MessagingActor, journey: MobileMessagingJourney,
        journey_id: str, conversation_id: str, source_spec: Any,
        resources: Mapping[str, Any], server_url: str,
        expected_build_identity: Mapping[str, Any],
    ) -> dict[str, Any]:
        """Mandatory continuation of the original command/draft Recovery Journey."""
        parent = self._parent_runtime
        if parent is None:
            raise GateError("Archive Recovery requires its original complete parent Journey")
        native_input_probe = require_native_input_probe(
            parent.probe_native_recovery_input(sender_session),
        )
        target_spec = parent.recovery_archive_spec(source_spec)
        preparation = self._mapping(resources.get("archivePreparation"), "Archive creation binding")
        def receiver_binding() -> dict[str, Any]:
            return {
                "appiumSessionId": self._text(receiver_session.session_id, "Bob original Appium session"),
                "providerId": self._text(receiver_session.device.identifier, "Bob original provider device"),
                "scope": self._mapping(receiver_session.call_action("lifecycle.scope.read"), "Unchanged Bob scope"),
            }

        receiver_scope = receiver_binding()
        original = f"archiveoriginal{journey_id}"
        edited = f"archiveedited{journey_id}"
        control = f"archivecontrol{journey_id}"
        texts = {
            "root": f"archiveroot{journey_id}", "quote": f"archivequote{journey_id}",
            "thread": f"archivethread{journey_id}", "edited": original, "control": control,
        }
        ids: dict[str, str] = {}
        known: dict[str, dict[str, str | None]] = {}
        captures: dict[str, dict[str, Any]] = {}

        def capture(stage: str, session: Any) -> None:
            if ARCHIVE_CAPTURE_CLIENTS.get(stage) != session.client_id or stage in captures:
                raise GateError("Archive UI capture has a wrong or repeated client/stage")
            captures[stage] = self._capture_client(
                artifacts, session, f"archive/{session.client_id}/{stage}",
            )

        def wait_consumed(
            session: Any, message_id: str, text: str, *,
            edited_body: bool = False, sender_ptid: str = sender.ptid,
        ):
            return journey.wait_for_message(
                session, conversation_id, message_id,
                lambda row: row.get("editedText" if edited_body else "plaintext") == text
                and row.get("senderPtid") == sender_ptid
                and type(row.get("eventSequence")) is int and row["eventSequence"] > 0,
                "Archive message authority consumption",
            )[0]

        for kind, text in texts.items():
            payload = {"conversationId": conversation_id, "plaintext": text}
            if kind == "quote":
                payload["replyToMessageId"] = ids["root"]
            elif kind == "thread":
                payload.update(replyToMessageId=ids["root"], threadRootMessageId=ids["root"])
            pending = journey.call_write_action(
                sender_session, sender.client_id, "messaging.send", payload,
                "Archive history production send",
            )
            if pending.get("state") != "pending":
                raise GateError("Archive history write was not adopted as a command")
            message_id = self._text(pending.get("messageId"), "Archive message ID")
            ids[kind] = message_id
            for session in (sender_session, receiver_session):
                wait_consumed(session, message_id, text)
            known[message_id] = {
                "originalPlaintextSha256": hashlib.sha256(text.encode()).hexdigest(),
                "editedTextSha256": None,
            }
        edit_command = journey.call_write_action(
            sender_session, sender.client_id, "messaging.interact",
            {"kind": "edit", "conversationId": conversation_id,
             "messageId": ids["edited"], "plaintext": edited},
            "Archive history consumed edit",
        )
        if edit_command.get("state") != "pending":
            raise GateError("Archive edit was not adopted as a command")
        for session in (sender_session, receiver_session):
            wait_consumed(session, ids["edited"], edited, edited_body=True)
        known[ids["edited"]]["editedTextSha256"] = hashlib.sha256(edited.encode()).hexdigest()
        selection = {"conversationId": conversation_id, "messageIds": list(ids.values())}
        source = require_archive_readback(
            sender_session.call_action("recovery.archive.observation", {
                "action": "source", "selection": selection,
            }), selection=selection, phase="source_persisted_before_backup",
        )
        for row in source["rows"]["messages"]:
            if any(row[key] != value for key, value in known[row["messageId"]].items()):
                raise GateError("Archive source did not retain independently known message bodies")
        root, quote, thread = source["rows"]["messages"][:3]
        if (
            quote["replyToMessageId"] != root["messageId"]
            or quote["threadRootMessageId"] is not None
            or thread["replyToMessageId"] != root["messageId"]
            or thread["threadRootMessageId"] != root["messageId"]
        ):
            raise GateError("Archive source lost its distinct quote and thread relationships")

        destination = None
        destination_scope = None
        observer_armed = False
        try:
            sender_session.call_action(
                "navigation.apply", {"kind": "primary", "routeId": "tab:settings"},
            )
            self._click_ui(
                sender_session, '[data-action-id="me.setting.privacy-security"]',
                "Open visible privacy and security Settings",
            )
            parent.recovery_native_operation(
                "native_recovery_begin_backup", {"clientId": sender.client_id},
            )
            self._click_ui(
                sender_session, '[data-action-id="settings-backup-create"]',
                "Create backup through visible Settings",
            )
            parent.recovery_native_operation(
                "native_recovery_confirm_backup", {"clientId": sender.client_id},
            )
            sender_session.switch_to_app_webview()
            completion = self._wait_for_value(
                lambda: sender_session.call_action("recovery.backup.completion"),
                "Visible Settings backup completion",
            )
            while completion["result"]["state"] in {"pending_confirmation", "pending_keys"}:
                previous_operation = completion["operationId"]
                self._click_ui(
                    sender_session, '[data-action-id="settings-backup-retry"]',
                    "Retry the same visible pending backup",
                )
                completion = self._wait_for_value(
                    lambda: (value if (value := sender_session.call_action(
                        "recovery.backup.completion",
                    )) and value.get("operationId") != previous_operation else None),
                    "Visible Settings retry completion",
                )
            inventory = sender_session.call_action("recovery.backup.inventory")
            require_settings_backup_ready(completion, inventory)
            after_backup = require_archive_readback(
                sender_session.call_action("recovery.archive.observation", {
                    "action": "source", "selection": selection,
                }), selection=selection, phase="source_persisted_before_backup",
            )
            if source != after_backup:
                raise GateError("Archive source changed during the visible backup")
            capture("backup-ready", sender_session)

            destination = self._start_social_session(artifacts, server_url, target_spec)
            destination_build = self._verify_build_identity(
                destination, expected_build_identity, "Fresh archive installation build",
            )
            # Login creates a pending engine. Never import Alice's retained seed
            # or wait for ACTIVE before the actual native recovery decision.
            station = self._mapping(destination.call_action(
                "station.add", {"url": sender.station_url},
            ), "Archive destination Station")
            if station.get("verifiedStationPeerId") != sender.station_peer_id:
                raise GateError("Archive destination verified another Station")
            access = self._mapping(destination.call_action(
                "access.submit", {"kind": "start"},
            ), "Archive destination access")
            decision = self._mapping(access.get("decision"), "Archive access decision")
            if decision.get("state") == "ACCESS_DECISION_STATE_GRANTED":
                raise GateError("Fresh archive destination unexpectedly retained authenticated access")
            access = self._mapping(destination.call_action("access.submit", {
                "kind": "login", "attemptId": self._text(decision.get("attemptId"), "Archive login attempt"),
                "email": journey._station_account_email(sender), "password": ACTOR_PASSWORD,
            }), "Archive destination login")
            authenticated = self._mapping(access.get("session"), "Archive authenticated session")
            if (
                authenticated.get("stationPeerId") != sender.station_peer_id
                or authenticated.get("actorPtid") != sender.ptid
            ):
                raise GateError("Archive login does not bind original Alice")
            self._restart_ios_application(destination, force_kill=False)
            pending_scope = self._wait_for_archive_pending_engine(
                destination, profile_id=source["profileId"],
                station_peer_id=sender.station_peer_id,
                station_origin=sender.station_url.rstrip("/"), actor_ptid=sender.ptid,
            )
            destination_scope = {
                "profileId": source["profileId"], "stationPeerId": sender.station_peer_id,
                "actorPtid": sender.ptid, "deviceId": pending_scope["deviceId"],
            }
            armed = destination.call_action("recovery.archive.observation", {
                "action": "arm", "selection": selection,
            })
            if armed is not None:
                raise GateError("Archive pending observer did not return its original arm result")
            observer_armed = True
            parent.recovery_native_operation("native_recovery_begin_restore", {
                "clientId": sender.client_id, "destinationClientId": destination.client_id,
            })
            self._click_ui(
                destination, '[data-acceptance-id="recovery-actor-identity-submit"]',
                "Open the real native recovery input",
            )
            parent.recovery_native_operation(
                "native_recovery_submit_restore", {"clientId": sender.client_id},
            )
            destination.switch_to_app_webview()
            # Consume the saved PRE-activation capture before any live repair or
            # explicit polling of history. A null/second read cannot be repaired.
            restored = destination.call_action("recovery.archive.observation", {"action": "read"})
            require_archive_preserved(
                source, after_backup, restored, selection=selection,
                destination_scope=destination_scope,
            )
            observer_armed = False
            recovered_actor = dataclasses.replace(sender, client_id=destination.client_id)
            journey.wait_for_authenticated_runtime(destination, recovered_actor)
            self._open_chat_conversation(destination, conversation_id)
            visible = self._archive_visible_history(
                destination, ids, texts, edited, original,
                capture=lambda stage: capture(stage, destination),
            )
            searches = {
                key: self._archive_search(
                    destination, conversation_id, token, expected_id,
                    capture=lambda stage=key: capture(f"search-{stage}", destination),
                ) for key, token, expected_id in (
                    ("edited", edited, ids["edited"]), ("original", original, None),
                )
            }
            redaction_command = journey.call_write_action(
                destination, destination.client_id, "messaging.interact",
                {"kind": "retract", "conversationId": conversation_id, "messageId": ids["edited"]},
                "Retract restored history through its real command",
            )
            if redaction_command.get("state") != "pending":
                raise GateError("Archive retraction was not adopted as a command")
            for session in (destination, receiver_session):
                journey.wait_for_message(
                    session, conversation_id, ids["edited"],
                    lambda row: row.get("retracted") is True,
                    "Restored message retraction consumption",
                )
            redaction = require_archive_readback(
                destination.call_action("recovery.archive.observation", {
                    "action": "source", "selection": selection,
                }), selection=selection, phase="source_persisted_before_backup",
                scope=destination_scope,
            )
            redacted_row = next(row for row in redaction["rows"]["messages"]
                                if row["messageId"] == ids["edited"])
            if (
                redacted_row["retracted"] is not True
                or redacted_row["originalPlaintextSha256"] != hashlib.sha256(b"").hexdigest()
                or redacted_row["editedTextSha256"] is not None
                or redacted_row["editedAtUnixMs"] is not None
            ):
                raise GateError("Restored retraction retained original or edited plaintext")
            searches.update({
                key: self._archive_search(
                    destination, conversation_id, token, expected_id,
                    capture=lambda stage=key: capture(f"search-{stage}", destination),
                ) for key, token, expected_id in (
                    ("redactedEdited", edited, None), ("redactedOriginal", original, None),
                    ("control", control, ids["control"]),
                )
            })
            self._open_chat_conversation(destination, conversation_id)
            redaction_ui = self._wait_for_value(
                lambda: destination.execute_script("""
const visible = n => n && !n.closest('[hidden],[inert]') && n.getClientRects().length > 0;
const row = Array.from(document.querySelectorAll('[data-message-ulid]'))
  .find(n => n.dataset.messageUlid === arguments[0] && visible(n));
const control = Array.from(document.querySelectorAll('[data-message-ulid]'))
  .find(n => n.dataset.messageUlid === arguments[1] && visible(n));
return row?.dataset.messageRetracted === 'true' && !row.querySelector('.message-text,.message-reply-quote')
  && control?.querySelector('.message-text')?.textContent === arguments[2]
  ? {messageId: arguments[0], controlMessageId: arguments[1], bodyAbsent: true, controlVisible: true} : null;
""", ids["edited"], ids["control"], control),
                "Visible retracted placeholder and retained control",
            )
            capture("retraction", destination)
            continuation: dict[str, Any] = {}
            for direction, outgoing, incoming, actor in (
                ("forward", destination, receiver_session, recovered_actor),
                ("reverse", receiver_session, destination, receiver),
            ):
                text = f"archivecontinuation{direction}{journey_id}"
                command = journey.call_write_action(
                    outgoing, actor.client_id, "messaging.send",
                    {"conversationId": conversation_id, "plaintext": text},
                    "Archive encrypted continuation",
                )
                if command.get("state") != "pending":
                    raise GateError("Archive continuation was not adopted as a command")
                message_id = self._text(command.get("messageId"), "Continuation message ID")
                row = wait_consumed(incoming, message_id, text, sender_ptid=actor.ptid)
                self._open_chat_conversation(incoming, conversation_id)
                self._wait_for_value(
                    lambda: self._reveal_chat_message(
                        incoming, conversation_id, message_id=message_id,
                    ),
                    "Exact archive continuation row is visible",
                )
                self._wait_for_value(
                    lambda: incoming.execute_script("""
return Array.from(document.querySelectorAll('[data-message-ulid]')).some(n =>
  n.dataset.messageUlid === arguments[0] && !n.closest('[hidden],[inert]')
  && n.getClientRects().length > 0 && n.querySelector('.message-text')?.textContent === arguments[1]) || null;
""", message_id, text), "Visible decrypted archive continuation",
                )
                capture(f"continuation-{direction}", incoming)
                continuation[direction] = {
                    "messageId": message_id, "expectedPlaintextSha256": hashlib.sha256(text.encode()).hexdigest(),
                    "plaintextSha256": hashlib.sha256(self._text(row.get("plaintext"), "Received text").encode()).hexdigest(),
                    "senderPtid": self._text(row.get("senderPtid"), "Continuation sender"),
                    "eventSequence": row["eventSequence"],
                }
            receiver_after = receiver_binding()
            if receiver_after != receiver_scope:
                raise GateError("Archive continuation replaced or reseeded Bob")
            return {
                "nativeInputProbe": native_input_probe,
                "selection": selection, "messageIds": ids, "knownMessages": known,
                "source": source, "afterBackup": after_backup, "restored": restored,
                "destinationScope": destination_scope, "destinationPreparation": preparation,
                "destinationAuthentication": authenticated, "destinationBuildIdentity": destination_build,
                "backupCompletion": completion, "inventory": inventory,
                "visibleHistory": visible, "search": searches, "redaction": redaction,
                "redactionUi": redaction_ui, "continuation": continuation,
                "receiverScopeBefore": receiver_scope, "receiverScopeAfter": receiver_after,
                "captures": captures,
            }
        finally:
            try:
                parent.recovery_native_operation("native_recovery_clear", {"clientId": sender.client_id})
                if observer_armed and destination is not None:
                    destination.switch_to_app_webview()
                    if destination.call_action("recovery.archive.observation", {"action": "cancel"}) is not None:
                        raise GateError("Archive observer cancellation failed")
            finally:
                if destination_scope is not None:
                    try:
                        retire_preset_actor_device(
                            station_url=sender.station_url, station_peer_id=sender.station_peer_id,
                            role=sender.role, account=journey._station_account_email(sender),
                            password=ACTOR_PASSWORD, actor_ptid=sender.ptid,
                            device_id=destination_scope["deviceId"],
                            preserved_device_ids={
                                source["deviceId"], receiver_scope["scope"]["deviceId"],
                            },
                        )
                    except Exception as error:
                        self.cleanup.append({
                            "resource": "archive-destination-enrollment",
                            "status": "failed", "errorType": type(error).__name__,
                        })
                    else:
                        self.cleanup.append({
                            "resource": "archive-destination-enrollment", "status": "passed",
                        })

    def _wait_for_archive_pending_engine(
        self, session: Any, *, profile_id: str, station_peer_id: str,
        station_origin: str, actor_ptid: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            scope = self._mapping(
                session.call_action("lifecycle.scope.read"), "Archive authenticated scope",
            )
            for key, expected in (
                ("activeStationPeerId", station_peer_id), ("activeActorPtid", actor_ptid),
            ):
                if scope.get(key) is None or scope.get(key) == "":
                    return None
                if scope[key] != expected:
                    raise GateError("Archive authenticated scope belongs to another account")
            if scope.get("deviceId") is None or scope.get("deviceId") == "":
                return None
            device_id = self._text(scope["deviceId"], "Archive destination device")
            observed = session.call_action("recovery.archive.observation", {"action": "scope"})
            if observed is None:
                return None
            runtime = self._mapping(observed, "Archive native pending engine scope")
            route = self._mapping(
                session.call_action("station.route.snapshot"), "Archive Station route",
            )
            binding = self._mapping(route.get("binding"), "Archive native route binding")
            entries = route.get("entries")
            stations = [
                entry for entry in entries
                if isinstance(entry, Mapping) and entry.get("stationPeerId") == station_peer_id
            ] if isinstance(entries, list) else []
            if (
                route.get("activeStationPeerId") != station_peer_id
                or binding.get("stationPeerId") != station_peer_id
                or len(stations) != 1
                or self._text(stations[0].get("url"), "Archive public Station origin").rstrip("/")
                != station_origin
            ):
                raise GateError("Archive Station route belongs to another scope")
            # The native session and engine use the route owner's transport
            # origin; the selected Station URL remains its public identity.
            transport_origin = self._text(
                binding.get("transportOrigin"), "Archive native transport origin",
            )
            if any(runtime.get(key) != expected for key, expected in (
                ("profileId", profile_id), ("stationPeerId", station_peer_id),
                ("stationOrigin", transport_origin), ("actorPtid", actor_ptid),
                ("deviceId", device_id),
            )):
                raise GateError("Archive native engine belongs to another scope")
            generation = runtime.get("activationGeneration")
            if (
                runtime.get("capturePhase") != "pending_engine_before_restore"
                or runtime.get("deviceEnrolled") is not False
                or type(generation) is not int or generation <= 0
            ):
                raise GateError("Archive native engine is not pending identity recovery")
            return scope

        # The native archive owner observes a retained pending engine even when
        # identity continuity failure has ended its worker.
        return self._wait_for_value(read, "Archive pending authenticated native engine")

    def _archive_visible_history(
        self, session: Any, ids: Mapping[str, str], texts: Mapping[str, str],
        edited: str, original: str, *, capture: Callable[[str], None],
    ) -> dict[str, Any]:
        history = self._wait_for_value(
            lambda: session.execute_script("""
const visible = n => n && !n.closest('[hidden],[inert]') && n.getClientRects().length > 0;
const rows = Array.from(document.querySelectorAll('[data-message-ulid]')).filter(visible);
const row = id => rows.find(n => n.dataset.messageUlid === id);
const edit = row(arguments[0]), quote = row(arguments[1]);
const body = edit?.querySelector('.message-text')?.textContent;
const label = Array.from(edit?.querySelectorAll('.message-meta-row > span') || [])
  .map(n => n.textContent?.trim()).find(t => /^(edited|已编辑)$/i.test(t));
const preview = quote?.querySelector('.message-reply-quote')?.textContent?.trim();
return body === arguments[2] && !edit.textContent.includes(arguments[3]) && label
  && preview?.includes(arguments[4]) ? {editedText: body, editedLabel: label, quotePreview: preview} : null;
""", ids["edited"], ids["quote"], edited, original, texts["root"]),
            "Visible restored edit metadata and quote preview",
        )
        capture("history-edit-quote")
        self._click_ui(session, f'[data-action-id="chat.quote.{ids["quote"]}"]', "Reveal restored quote target")
        self._wait_for_value(
            lambda: session.execute_script("""
return Array.from(document.querySelectorAll('[data-message-ulid]')).some(n =>
  n.dataset.messageUlid === arguments[0] && n.querySelector('.message-text')?.textContent === arguments[1]
  && !n.closest('[hidden],[inert]') && n.getClientRects().length > 0) || null;
""", ids["root"], texts["root"]), "Visible restored quote target",
        )
        capture("history-quote-target")
        self._click_ui(session, f'[data-message-thread-root="{ids["root"]}"]', "Open restored thread")
        thread = self._wait_for_value(
            lambda: session.execute_script("""
const visible = n => n && !n.closest('[hidden],[inert]') && n.getClientRects().length > 0;
const tree = Array.from(document.querySelectorAll('[data-thread-root]'))
  .find(n => n.dataset.threadRoot === arguments[0] && visible(n));
const ids = Array.from(tree?.querySelectorAll('[data-message-ulid]') || []).filter(visible).map(n => n.dataset.messageUlid);
return ids.includes(arguments[0]) && ids.includes(arguments[1])
  ? {rootMessageId: arguments[0], replyMessageId: arguments[1], visibleMessageIds: ids} : null;
""", ids["root"], ids["thread"]), "Visible restored root and thread reply",
        )
        capture("history-thread")
        return {
            "editedMessageId": ids["edited"],
            "editedTextSha256": hashlib.sha256(history["editedText"].encode()).hexdigest(),
            "editedLabel": history["editedLabel"],
            "quoteMessageId": ids["quote"], "quoteTargetMessageId": ids["root"],
            "quotePreview": history["quotePreview"], "thread": thread,
        }

    def _archive_search(
        self, session: Any, conversation_id: str, token: str, expected_id: str | None,
        *, capture: Callable[[], None],
    ) -> dict[str, Any]:
        def read_native() -> tuple[Any] | None:
            try:
                return (session.call_action("messaging.search", {
                    "conversationId": conversation_id, "query": token, "limit": 100,
                }),)
            except DriverError as error:
                # The async result's error envelope can be interpreted by
                # Appium before call_action sees it. Match only that exact
                # source-change code, never a transport failure mentioning it.
                if not re.fullmatch(
                    r"Mobile Acceptance action 'messaging\.search' "
                    r"(?:failed: |transport failed: Appium POST "
                    r"/session/[^/]+/execute/async failed with )SEARCH_SOURCE_CHANGED",
                    str(error),
                ):
                    raise
                return None

        native, = self._wait_for_value(
            read_native, "Archive native search with a stable source revision",
        )
        if not isinstance(native, list) or any(not isinstance(row, Mapping) for row in native):
            raise GateError("Archive search returned an invalid native result list")
        native_ids = [self._text(row.get("messageId"), "Archive search message ID") for row in native]
        if (expected_id is None and native_ids) or (expected_id is not None and native_ids != [expected_id]):
            raise GateError("Archive search did not index only the current effective body")
        session.call_action("navigation.apply", {"kind": "primary", "routeId": "tab:chat"})
        self._click_ui(session, '[data-action-id="messages.new"]', "Open Messages menu before archive search")
        self._click_ui(session, '[data-action-id="messages.global-search"]', "Open visible message search")
        self._click_ui(session, '[data-search-filter="messages"]', "Select visible message search")
        changed = session.execute_script("""
const field = document.querySelector('#mobile-search-input');
const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
if (!field || !setter) return false;
setter.call(field, arguments[0]); field.dispatchEvent(new Event('input', {bubbles:true})); return true;
""", token)
        if changed is not True:
            raise GateError("Archive visible search input did not accept its query")
        self._click_ui(session, '[data-action-id="mobile-search-submit"]', "Submit visible archive search")
        observed = self._wait_for_value(
            lambda: session.execute_script("""
const visible = n => n && !n.closest('[hidden],[inert]') && n.getClientRects().length > 0;
const page = Array.from(document.querySelectorAll('[data-product-surface="search.mobile"]')).find(visible);
if (!page || page.dataset.searchState !== 'ready' || page.querySelector('[role="alert"]')
  || page.querySelector('#mobile-search-input')?.value !== arguments[0]) return null;
const coverage = Array.from(page.querySelectorAll('[data-source-state]')).map(n => n.dataset.sourceState);
if (!coverage.length || coverage.some(s => s !== '1')) return null;
const rows = Array.from(page.querySelectorAll('[data-entity="search-result"]')).filter(visible);
if (arguments[1] === null) {
  if (rows.length || !Array.from(page.querySelectorAll('.mobile-search-state strong')).some(n => n.textContent.includes(arguments[0]))) return null;
} else if (rows.length !== 1 || rows[0].dataset.resourceId !== arguments[1]
  || !rows[0].textContent.includes(arguments[0])) return null;
return {query: arguments[0], messageIds: rows.map(n => n.dataset.resourceId), coverage};
""", token, expected_id), "Ready visible archive search with current coverage",
        )
        capture()
        return {"nativeMessageIds": native_ids, "visible": observed}

    def _draft_restoration(self, session: Any) -> DraftRestoration:
        def visible(selector: str) -> bool:
            value = session.execute_script(DOM_OBSERVE, selector, "", None)
            if not isinstance(value, Mapping) or not isinstance(value.get("visible"), bool):
                raise GateError("Draft restore visibility observation is invalid")
            return value["visible"]

        return DraftRestoration(
            wait=self._wait_for_value, visible=visible,
            click=lambda selector: self._click_ui(
                session, selector, "Restore retained drafts after process restart",
            ),
            absent=lambda selector: session.execute_script(
                "return document.querySelector(arguments[0]) === null;", selector,
            ) is True,
            call_action=session.call_action,
        )

    def run_chat_native_text(
        self, *, artifacts: ArtifactSession, sender_session: Any,
        receiver_session: Any, conversations: Mapping[str, Any],
        journey: MobileMessagingJourney, journey_id: str,
    ) -> dict[str, Any]:
        """Send through mounted composers and require the same receiver DOM ID."""
        if sender_session.platform != "ios" or receiver_session.platform != "ios":
            raise GateError("Chat native text requires two owned iOS Simulators")
        result: dict[str, Any] = {}
        for kind in ("direct", "group"):
            conversation = self._mapping(conversations.get(kind), f"{kind} Chat journey")
            conversation_id = self._text(
                conversation.get("conversationId"), f"{kind} conversation ID",
            )
            for session in (sender_session, receiver_session):
                self._open_chat_conversation(session, conversation_id, kind=kind)
            directions = {}
            for direction, sender, receiver in (
                ("forward", sender_session, receiver_session),
                ("reverse", receiver_session, sender_session),
            ):
                text = f"native-text-{journey_id}-{kind}-{direction}"
                draft = f"unsent-{journey_id}-{kind}-{direction}"
                def exercise():
                    self._write_chat_composer_draft(receiver, draft)
                    return self._exercise_chat_native_typing(
                        sender, receiver, text=text, label=f"{kind} {direction}",
                    )

                typing = observe_native_typing(
                    artifacts=artifacts, sessions=(sender, receiver),
                    path=f"diagnostics/typing-{kind}-{direction}.json",
                    exercise=exercise,
                )
                self._write_chat_composer_draft(sender, text)
                journey._wait_for_mobile_write_admission(
                    sender, f"{kind} {direction} native text sender",
                )
                self._click_ui(
                    sender, '[data-action-id="chat.send-message"]',
                    f"{kind} {direction} visible text send",
                )

                def sent_row() -> dict[str, Any] | None:
                    row = self._reveal_chat_message(
                        sender, conversation_id, text=text,
                    )
                    if row is None:
                        error = sender.execute_script(
                            """
return Array.from(document.querySelectorAll('[role="alert"]'))
  .filter(node => !node.closest('[hidden], [inert]')
    && node.getClientRects().length > 0
    && getComputedStyle(node).visibility !== 'hidden')
  .map(node => node.textContent.trim()).filter(Boolean).join('; ');
"""
                        )
                        if error:
                            recovery = sender.call_action("recovery.snapshot")
                            raise GateError(
                                f"{kind} {direction} visible send failed: {error}; "
                                f"recovery={json.dumps(recovery, sort_keys=True)}"
                            )
                    return row

                message_id = self._text(
                    self._wait_for_value(sent_row, f"{kind} {direction} sender text")["messageId"],
                    "Native Chat text message ID",
                )
                sender_ui = self._wait_for_chat_ui_state(
                    sender, message_id=message_id, message_text=text, draft_text="",
                    label=f"{kind} {direction} sender message and cleared composer",
                )
                self._wait_for_value(
                    lambda: self._reveal_chat_message(
                        receiver, conversation_id, message_id=message_id,
                    ),
                    f"{kind} {direction} exact receiver text row is visible",
                )
                receiver_ui = self._wait_for_chat_ui_state(
                    receiver, message_id=message_id, message_text=text, draft_text=draft,
                    label=f"{kind} {direction} receiver plaintext and preserved draft",
                )
                receipt = self._wait_for_value(
                    lambda: sender.execute_script(
                        """
const row = Array.from(document.querySelectorAll('[data-message-ulid]')).find(
  node => node.getAttribute('data-message-ulid') === arguments[0]
    && !node.closest('[hidden], [inert]') && node.getClientRects().length > 0
);
const marker = row?.querySelector('[data-message-delivery]');
if (!marker || marker.getClientRects().length === 0 || getComputedStyle(marker).visibility === 'hidden') return null;
const state = marker.getAttribute('data-message-delivery');
return state === 'delivered' || state === 'read' ? state : null;
""",
                        message_id,
                    ),
                    f"{kind} {direction} sender delivered/read receipt",
                )
                capture_id = f"{journey_id}-{kind}-{direction}-text"
                directions[direction] = {
                    "conversationId": conversation_id, "messageId": message_id,
                    "plaintext": text, "senderUi": sender_ui, "receiverUi": receiver_ui,
                    "senderReceipt": receipt, "harnessSendUsed": False,
                    "typingObservation": typing, "typingCleared": True,
                    "senderCapture": self._capture_client(artifacts, sender, f"{capture_id}-sender"),
                    "receiverCapture": self._capture_client(artifacts, receiver, f"{capture_id}-receiver"),
                }
            result[kind] = directions
        return result

    def _exercise_chat_native_typing(
        self, sender: Any, receiver: Any, *, text: str, label: str,
    ) -> dict[str, Any]:
        selector = (
            '.chat-thread-page:not([hidden], [inert], [hidden] *, [inert] *) '
            '.chat-thread-header .header-title-stack'
        )
        # The reverse sender retains the draft deliberately checked above.
        # Clear it through its composer, then require idle before arming a
        # fresh receiver observation. Never attribute that old pulse to input.
        self._write_chat_composer_draft(sender, "")
        self._wait_for_value(
            lambda: receiver.execute_script(DOM_TARGET + """
const node = uniqueDOMTarget(arguments[0], {action: 'observe'});
return Boolean(node) && !arguments[1].some(
  text => (node.textContent || '').includes(text)
);
""", selector, ["Typing...", "正在输入..."]) or None,
            f"{label} receiver typing idle",
        )
        return _exercise_typing(
            write=lambda value: self._write_chat_composer_draft(sender, value),
            observe=lambda: DOMObservation(
                receiver, selector, ["Typing...", "正在输入..."], 30.0,
            ),
            # _wait_for_value accepts False as a value; typing requires True.
            wait=lambda read, description: self._wait_for_value(
                lambda: read() or None, description,
            ),
            text=text, direction=label,
        )

    def run_chat_native_media(
        self, *, artifacts: ArtifactSession, sender_session: Any,
        receiver_session: Any, conversations: Mapping[str, Any],
        journey: MobileMessagingJourney, journey_id: str,
    ) -> dict[str, Any]:
        if sender_session.platform != "ios" or receiver_session.platform != "ios":
            raise GateError("Chat native media requires two owned iOS Simulators")
        for session in (sender_session, receiver_session):
            seeded = subprocess.run(
                ["xcrun", "simctl", "addmedia", session.device.identifier,
                 str(REPO_ROOT / "apps/mobile/src-tauri/icons/icon.png")],
                capture_output=True, text=True, timeout=30, check=False,
            )
            if seeded.returncode != 0:
                raise GateError("Could not seed the owned Chat Simulator photo library")
        result: dict[str, Any] = {}
        for kind in ("direct", "group"):
            conversation = self._mapping(conversations.get(kind), f"{kind} Chat journey")
            conversation_id = self._text(conversation.get("conversationId"), f"{kind} conversation ID")
            self._open_chat_conversation(sender_session, conversation_id, kind=kind)
            self._open_chat_conversation(receiver_session, conversation_id, kind=kind)
            directions = {}
            for direction, sender, receiver in (
                ("forward", sender_session, receiver_session),
                ("reverse", receiver_session, sender_session),
            ):
                media_id = f"{journey_id}-{kind}-{direction}"
                image = self._run_native_chat_image(
                    artifacts=artifacts, sender_session=sender,
                    receiver_session=receiver, conversation_id=conversation_id,
                    journey_id=media_id, journey=journey,
                )
                voice = self._run_recorded_voice(
                    artifacts=artifacts, sender_session=sender,
                    receiver_session=receiver, conversation_id=conversation_id,
                    journey_id=media_id, journey=journey,
                )
                directions[direction] = {
                    "conversationId": conversation_id, "image": image, "voice": voice,
                    "receiverCapture": self._capture_client(
                        artifacts, receiver, f"{media_id}-media-receiver",
                    ),
                }
            result[kind] = directions
        return result

    def _wait_for_chat_keyboard_dismissal(self, session: Any) -> dict[str, Any]:
        session.switch_to_native()

        def read() -> dict[str, Any] | None:
            markup = session.get_page_source()
            try:
                tree = ElementTree.fromstring(markup)
            except ElementTree.ParseError as error:
                raise GateError("Chat keyboard dismissal tree is malformed") from error
            if not any(node.tag == "XCUIElementTypeApplication" for node in tree.iter()):
                raise GateError("Chat keyboard dismissal tree has no application")
            visible_keyboards = [
                node for node in tree.iter()
                if node.tag == "XCUIElementTypeKeyboard"
                and node.attrib.get("visible", "true") != "false"
            ]
            if visible_keyboards:
                return None
            return {"visibleKeyboardCount": len(visible_keyboards), "markup": markup}

        return self._wait_for_value(read, "Native Chat keyboard dismissal")

    def _read_chat_composer_geometry(self, session: Any) -> dict[str, Any]:
        """Read the original two-frame oracle without an Appium async callback."""
        key = f"__peersChatComposerGeometry{time.time_ns()}"
        try:
            started = session.execute_script("""
const key=arguments[0];
const result={state:'pending'};
window[key]=result;
const done=value=>{
  if(window[key]===result){result.state='done';result.value=value;}
};
const fail=error=>{
  if(window[key]===result){
    result.state='error';result.error=String(error&&error.message||error);
  }
};
requestAnimationFrame(()=>{try{requestAnimationFrame(()=>{try{
  const visible=n=>!n.closest('[hidden],[inert]')&&n.getClientRects().length>0;
  const input=Array.from(document.querySelectorAll('textarea.message-composer-input')).find(visible);
  const page=input?.closest('.chat-thread-page');
  const frame=input?.closest('[data-appearance="composer"]');
  const panels=Array.from(page?.querySelectorAll('.message-composer-panel')||[]).filter(visible);
  const rect=n=>{const r=n.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom};};
  const rows=Array.from(page?.querySelectorAll('[data-message-ulid]')||[]).filter(visible);
  const last=rows.at(-1);
  const occluder=panels[0]||frame;
  const fr=frame?rect(frame):null;
  const controls=Array.from(frame?.querySelectorAll('[data-action-id]')||[]).filter(visible);
  const sheet=Array.from(document.querySelectorAll('.chat-action-sheet[role="dialog"]')).find(visible);
  const canvas=page?getComputedStyle(page).backgroundColor:'';
  const palette=document.createElement('canvas').getContext('2d');
  const color=value=>{palette.fillStyle=value;return palette.fillStyle;};
  const theme=getComputedStyle(page);
  const ownFill=color(theme.getPropertyValue('--pt-ownBubble').trim());
  const ownText=color(theme.getPropertyValue('--pt-onPrimary').trim());
  const ownBubbleColors=Array.from(page.querySelectorAll(
    '.message-bubble-row.mine .message-bubble:not(.message-bubble--bare-image)'
  )).filter(visible).map(n=>({
    fill:color(getComputedStyle(n).backgroundColor),
    text:color(getComputedStyle(n).color)
  }));
  done({
    sharedFrame:!!frame&&page.querySelectorAll('[data-appearance="composer"]').length===1,
    embeddedInput:!!input&&getComputedStyle(input).borderTopWidth==='0px'
      &&getComputedStyle(input).backgroundColor==='rgba(0, 0, 0, 0)',
    neutralCanvas:canvas===getComputedStyle(page.querySelector('.chat-thread-header')).backgroundColor
      &&canvas!=='rgb(238, 243, 251)',
    ownBubblesAligned:ownBubbleColors.length>0
      &&ownBubbleColors.every(n=>n.fill===ownFill&&n.text===ownText),
    ownBubbleColors,expectedOwnBubble:{fill:ownFill,text:ownText},
    controlsContained:!!fr&&controls.length>=3&&controls.every(n=>{
      const r=rect(n);return r.left>=fr.left&&r.right<=fr.right&&r.top>=fr.top&&r.bottom<=fr.bottom;
    }),
    frame:fr,viewport:{width:window.innerWidth,height:window.innerHeight},
    lastMessageClearance:last&&occluder?rect(occluder).top-rect(last).bottom:null,
    requiredClearance:parseFloat(getComputedStyle(page).getPropertyValue('--chat-scroll-bottom-clearance')),
    editableFocus:document.activeElement===input,
    panelCount:panels.length,
    sheet:sheet?rect(sheet):null
  });
}catch(error){fail(error);}});}catch(error){fail(error);}});
return true;
""", key)
            if started is not True:
                raise GateError("Native Chat UX geometry did not start")

            def read() -> dict[str, Any] | None:
                result = self._mapping(
                    session.execute_script("return window[arguments[0]];", key),
                    "Native Chat UX geometry slot",
                )
                if result.get("state") == "pending":
                    return None
                if result.get("state") == "error":
                    raise GateError(
                        f"Native Chat UX geometry failed: {redact_text(str(result.get('error')))}"
                    )
                if result.get("state") != "done":
                    raise GateError("Native Chat UX geometry state is invalid")
                return self._mapping(result.get("value"), "Native Chat UX observation")

            return self._wait_for_value(read, "Native Chat UX geometry")
        finally:
            if session.execute_script("delete window[arguments[0]]; return true;", key) is not True:
                raise GateError("Native Chat UX geometry slot cleanup failed")

    def run_chat_composer_ux(
        self, *, artifacts: ArtifactSession, sessions: Mapping[str, Any],
        conversations: Mapping[str, Any],
    ) -> dict[str, Any]:
        """Observe real Chat frames using the already-owned native sessions."""
        result: dict[str, Any] = {}
        for kind in ("direct", "group"):
            conversation = self._mapping(conversations.get(kind), f"{kind} Chat UX")
            for client_id in ("sim-ios", "sim-ios-peer"):
                session = sessions[client_id]
                self._open_chat_conversation(
                    session, self._text(conversation.get("conversationId"), "Chat UX conversation"),
                    kind=kind,
                )
                self._wait_ui(session, ".message-composer-bar", "Shared Chat writing dock")
                original = session.execute_script(
                    "return Array.from(document.querySelectorAll('textarea.message-composer-input'))"
                    ".find(n=>!n.closest('[hidden],[inert]')&&n.getClientRects().length)?.value;"
                )
                self._write_chat_composer_draft(session, "")
                states: dict[str, Any] = {}

                def capture(state: str) -> None:
                    session.switch_to_app_webview()
                    session.execute_script(
                        "const v=Array.from(document.querySelectorAll('[data-message-viewport]'))"
                        ".find(n=>!n.closest('[hidden],[inert]')&&n.getClientRects().length);"
                        "if(v)v.scrollTop=v.scrollHeight;"
                    )
                    image_decode = self._wait_for_visible_chat_images(session)
                    observation = self._read_chat_composer_geometry(session)
                    observation = self._mapping(observation, "Native Chat UX observation")
                    observation["imageDecode"] = image_decode
                    states[state] = {
                        "observation": observation,
                        **self._capture_client(artifacts, session, f"ux-{kind}-{client_id}-{state}"),
                    }
                    artifacts.write_json(
                        f"mobile-simulator-social/chat/ux-{kind}-{client_id}-{state}/geometry.json",
                        observation, role=f"mobile-chat-composer-geometry/{kind}/{client_id}/{state}",
                    )
                    frame = observation.get("frame") or {}
                    viewport = observation.get("viewport") or {}
                    clearance = observation.get("lastMessageClearance")
                    valid = (
                        all(observation.get(key) is True for key in
                            ("sharedFrame", "embeddedInput", "neutralCanvas",
                             "ownBubblesAligned", "controlsContained"))
                        and 0 <= frame.get("left", -1) < frame.get("right", 0) <= viewport.get("width", 0)
                        and 0 <= frame.get("top", -1) < frame.get("bottom", 0) <= viewport.get("height", 0)
                        and (state == "sheet" or
                             isinstance(clearance, (int, float))
                             and clearance >= observation.get("requiredClearance", 12) - 1)
                    )
                    if not valid:
                        raise GateError(f"Chat UX {kind}/{client_id}/{state}: {json.dumps(observation)}")

                capture("default")
                session.switch_to_native()
                native_input = self._wait_for_value(
                    lambda: self._find_native_element_or_none(
                        session, "type == 'XCUIElementTypeTextView' AND visible == true AND enabled == true",
                    ), "Native Chat text field",
                )
                session.click_element(native_input)
                self._wait_for_value(
                    lambda: self._find_native_element_or_none(
                        session, "type == 'XCUIElementTypeKeyboard' AND visible == true",
                    ), "Real iOS Chat keyboard",
                )
                keyboard_markup = session.get_page_source()
                keyboard = audit_keyboard_tree(keyboard_markup)
                artifacts.write_bytes(
                    f"mobile-simulator-social/chat/ux-{kind}-{client_id}-keyboard/accessibility.xml",
                    _redacted_markup(keyboard_markup), media_type="application/xml",
                    role=f"mobile-chat-keyboard-accessibility/{kind}/{client_id}",
                )
                capture("keyboard")
                states["keyboard"]["keyboardAudit"] = keyboard
                self._click_ui(session, '[data-action-id="chat.composer.emoji"]', "Open Chat emoji panel")
                self._wait_ui(session, ".emoji-panel", "Visible Chat emoji panel")
                dismissal = self._wait_for_chat_keyboard_dismissal(session)
                dismissal_ref = artifacts.write_bytes(
                    f"mobile-simulator-social/chat/ux-{kind}-{client_id}-emoji/accessibility.xml",
                    _redacted_markup(dismissal["markup"]), media_type="application/xml",
                    role=f"mobile-chat-emoji-keyboard-accessibility/{kind}/{client_id}",
                )
                capture("emoji")
                states["emoji"]["keyboardDismissal"] = {
                    "visibleKeyboardCount": dismissal["visibleKeyboardCount"],
                    "accessibility": dismissal_ref.to_dict(),
                }
                if states["emoji"]["observation"]["editableFocus"]:
                    raise GateError("Chat emoji panel retained editing focus")
                self._click_ui(session, '[data-action-id="chat.composer.tools"]', "Open Chat attachment panel")
                self._wait_ui(session, ".composer-tools-panel", "Visible Chat attachment panel")
                capture("tools")
                if states["tools"]["observation"]["panelCount"] != 1:
                    raise GateError("Chat input panels are not mutually exclusive")
                self._click_ui(session, '[data-action-id="chat.composer.tools"]', "Close Chat attachment panel")
                self._click_ui(session, "[data-chat-actions-open]", "Open conversation action sheet")
                self._wait_ui(session, ".chat-action-sheet[role=dialog]", "Conversation action sheet")
                capture("sheet")
                sheet = states["sheet"]["observation"].get("sheet") or {}
                viewport = states["sheet"]["observation"]["viewport"]
                if not (0 <= sheet.get("left", -1) and sheet.get("right", 1e6) <= viewport["width"]
                        and 0 <= sheet.get("top", -1) < sheet.get("bottom", 0) <= viewport["height"] + 1):
                    raise GateError("Chat conversation action sheet escapes the viewport")
                self._click_ui(session, ".chat-action-sheet-header button", "Close conversation action sheet")
                self._write_chat_composer_draft(session, original if isinstance(original, str) else "")
                result[f"{kind}:{client_id}"] = states
        return result

    def _wait_for_visible_chat_images(self, session: Any) -> dict[str, Any]:
        """Wait for actual visible image elements after reopening a thread."""
        last: dict[str, Any] = {}

        def read():
            nonlocal last
            last = self._mapping(session.execute_script("""
const view = Array.from(document.querySelectorAll('[data-message-viewport]'))
  .find(n => !n.closest('[hidden],[inert]') && n.getClientRects().length > 0);
if (!view) return {ready: false, images: []};
const bounds = view.getBoundingClientRect();
const images = Array.from(view.querySelectorAll('.mobile-attachment-image img'))
  .filter(n => {
    if (n.closest('[hidden],[inert]') || !n.getClientRects().length) return false;
    const r = n.getBoundingClientRect();
    return Math.min(r.bottom, bounds.bottom, innerHeight) > Math.max(r.top, bounds.top, 0)
      && Math.min(r.right, bounds.right, innerWidth) > Math.max(r.left, bounds.left, 0);
  }).map(n => ({
    attachmentId: n.closest('[data-attachment-id]')?.getAttribute('data-attachment-id'),
    complete: n.complete, naturalWidth: n.naturalWidth, naturalHeight: n.naturalHeight,
    opacity: Number(getComputedStyle(n).opacity),
    sourceScheme: n.currentSrc.split(':', 1)[0]
  }));
return {ready: images.every(n => n.complete && n.naturalWidth > 0
  && n.naturalHeight > 0 && n.opacity > 0), images};
"""), "Visible Chat image decode")
            if last.get("ready") is True:
                return last
            return None

        try:
            return self._wait_for_value(read, "Visible Chat images after conversation reopen")
        except GateError as error:
            raise GateError(f"{error}; last image observation={json.dumps(last)}") from error

    def _run_native_chat_image(
        self, *, artifacts: ArtifactSession, sender_session: Any,
        receiver_session: Any, conversation_id: str, journey_id: str,
        journey: MobileMessagingJourney,
    ) -> dict[str, Any]:
        text = f"native-image-{journey_id}"
        picker_attempt = 0

        def open_picker() -> None:
            nonlocal picker_attempt
            picker_attempt += 1
            # The empty writing dock exposes More; once the grid is open,
            # restore the text before selecting Album so cancellation still
            # has to preserve the actual visible draft.
            self._write_chat_composer_draft(sender_session, "")
            self._click_ui(sender_session, '[data-action-id="chat.composer.tools"]', "Open Chat composer tools")
            self._wait_ui(sender_session, '[data-action-id="chat.attach.album"]', "Chat Album selection action")
            self._write_chat_composer_draft(sender_session, text)
            self._wait_ui(sender_session, '[data-action-id="chat.attach.album"]', "Chat Album action with retained draft")
            sender_session.switch_to_native()
            # Web-context click is a RemoteDebugger JavaScript atom, which
            # cannot grant WKWebView's file input a native user activation.
            try:
                menu_base = f"mobile-simulator-social/chat/native-media/{journey_id}/menu-{picker_attempt}"
                artifacts.write_bytes(
                    f"{menu_base}.xml", _redacted_markup(sender_session.get_page_source()),
                    media_type="application/xml", role=f"mobile-chat-native-file-menu/{journey_id}/{picker_attempt}",
                )
                artifacts.write_bytes(
                    f"{menu_base}.png", sender_session.screenshot_bytes(),
                    media_type="image/png", role=f"mobile-chat-native-file-menu-screenshot/{journey_id}/{picker_attempt}",
                )
                album_action = self._wait_for_value(
                    lambda: self._find_native_element_or_none(
                        sender_session,
                        "visible == true AND "
                        "(type == 'XCUIElementTypeButton' OR type == 'XCUIElementTypeMenuItem') "
                        "AND (label == 'Album' OR label == '相册')",
                    ), "Native Chat Album action",
                )
                sender_session.click_element(album_action)
                library = self._wait_for_value(
                    lambda: self._find_native_element_or_none(
                        sender_session,
                        "(type == 'XCUIElementTypeButton' OR type == 'XCUIElementTypeStaticText') "
                        "AND (label == 'Photo Library' OR label == '照片图库' OR label == '照片图书馆')",
                    ), "WKWebView Photo Library action",
                )
            finally:
                base = f"mobile-simulator-social/chat/native-media/{journey_id}/entry-{picker_attempt}"
                artifacts.write_bytes(
                    f"{base}.xml", _redacted_markup(sender_session.get_page_source()),
                    media_type="application/xml", role=f"mobile-chat-native-picker-entry/{journey_id}/{picker_attempt}",
                )
                artifacts.write_bytes(
                    f"{base}.png", sender_session.screenshot_bytes(),
                    media_type="image/png", role=f"mobile-chat-native-picker-entry-screenshot/{journey_id}/{picker_attempt}",
                )
            sender_session.click_element(library)

        open_picker()
        cancel_predicate = (
            "type == 'XCUIElementTypeButton' AND visible == true AND enabled == true "
            "AND (label == 'Cancel' OR label == '取消')"
        )
        self._wait_for_value(
            lambda: True if self._find_native_element_or_none(
                sender_session,
                cancel_predicate,
            ) is not None else None, "Native Chat photo picker is presented",
        )
        native_ax = artifacts.write_bytes(
            f"mobile-simulator-social/chat/native-media/{journey_id}/picker.xml",
            _redacted_markup(sender_session.get_page_source()),
            media_type="application/xml", role=f"mobile-chat-native-photo-picker/{journey_id}",
        )
        native_image = artifacts.write_bytes(
            f"mobile-simulator-social/chat/native-media/{journey_id}/picker.png",
            sender_session.screenshot_bytes(), media_type="image/png",
            role=f"mobile-chat-native-photo-picker-screenshot/{journey_id}",
        )
        # PhotoKit replaces its entrance controls while presenting. Readiness
        # and evidence capture must not lend their old element to the action.
        cancel = self._wait_for_value(
            lambda: self._find_native_element_or_none(sender_session, cancel_predicate),
            "Cancel the presented native Chat photo picker",
        )
        sender_session.click_element(cancel)
        sender_session.switch_to_app_webview()
        cancelled = self._wait_for_value(
            lambda: sender_session.execute_script(
                """
const input = Array.from(document.querySelectorAll('textarea.message-composer-input'))
  .find(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
if (!input || input.value !== arguments[0]) return null;
const frame = input.closest('[data-navigation-frame]');
const focused = document.activeElement;
return {
  draftPreserved: true,
  attachmentCount: frame.querySelectorAll('[data-attachment-draft-id]').length,
  editableFocus: focused?.matches('input, textarea, [contenteditable="true"]') ?? false,
};
""", text,
            ), "Photo picker cancellation preserves the visible Chat draft",
        )
        if cancelled["attachmentCount"] != 0 or cancelled["editableFocus"]:
            raise GateError("Cancelling Chat photo selection changed attachments or focused an input")
        open_picker()
        selection = self._select_native_photo(sender_session, confirm_selection=True)
        sender_session.switch_to_app_webview()
        draft = self._wait_for_value(
            lambda: sender_session.execute_script(
                """
const row = Array.from(document.querySelectorAll('[data-attachment-draft-state="ready"]'))
  .find(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
const image = row?.querySelector('img');
return image?.complete && image.naturalWidth > 0
  ? {filename: row.getAttribute('data-attachment-filename'), naturalWidth: image.naturalWidth,
     naturalHeight: image.naturalHeight} : null;
"""
            ), "Native Chat photo stages and decodes in the visible composer",
        )
        journey._wait_for_mobile_write_admission(sender_session, "Native Chat photo sender")
        self._click_ui(sender_session, '[data-action-id="chat.send-message"]', "Send the native Chat photo")
        message = self._wait_received_media_message(receiver_session, conversation_id, text)
        attachment = self._mapping(message["attachments"][0], "Receiver photo attachment")
        if attachment.get("filename") != draft["filename"] or not str(attachment.get("mimeType", "")).startswith("image/"):
            raise GateError("Receiver photo metadata differs from the native selection")
        attachment_id = self._text(attachment.get("attachmentId"), "Receiver photo attachment ID")
        self._wait_for_value(
            lambda: True if journey._attachment_available(receiver_session, attachment_id) else None,
            "Receiver opens the selected Chat photo bytes",
        )
        decoded = self._wait_chat_media(receiver_session, attachment_id, "img")
        if (decoded["naturalWidth"], decoded["naturalHeight"]) != (draft["naturalWidth"], draft["naturalHeight"]):
            raise GateError("Receiver decoded photo dimensions differ from the selected draft")
        return {
            "draft": draft, "receiverMessageId": message["messageId"],
            "receiverDecoded": decoded, "cancelled": cancelled,
            "nativeAccessibility": native_ax.to_dict(), "nativeScreenshot": native_image.to_dict(),
            "nativeSelection": selection,
            "fixturePickerResultInjected": False,
        }

    def _select_native_photo(
        self, session: Any, *, confirm_selection: bool,
    ) -> dict[str, Any]:
        photo = self._wait_for_value(
            lambda: self._find_native_element_or_none(
                session, "type == 'XCUIElementTypeImage' AND name == 'PXGGridLayout-Info'",
            ), "Native photo grid item",
        )
        tree = ElementTree.fromstring(session.get_page_source())
        item = next(
            (node for node in tree.iter()
             if node.get("type") == "XCUIElementTypeImage"
             and node.get("name") == "PXGGridLayout-Info"),
            None,
        )
        if item is None:
            raise GateError("Selected native photo has no matching accessibility bounds")
        width, height = float(item.get("width", "0")), float(item.get("height", "0"))
        if not (0 < width < 10000 and 0 < height < 10000):
            raise GateError("Native photo accessibility bounds are invalid")
        # PhotoKit's virtual AX images can report visible=false even while
        # rendered. Tap the semantic element's observed center directly;
        # XCUIElement.tap() may otherwise try to scroll that virtual item.
        session.execute_script("mobile: tap", {
            "elementId": photo, "x": width / 2, "y": height / 2,
        })
        if confirm_selection:
            confirm = self._wait_for_value(
                lambda: self._find_native_element_or_none(
                    session,
                    "type == 'XCUIElementTypeButton' AND visible == true AND enabled == true AND "
                    "(label == 'Add' OR label == '添加' OR label == 'Done' OR label == '完成')",
                ), "Native photo selection enables confirmation",
            )
            session.click_element(confirm)
        self._wait_for_value(
            lambda: True if self._find_native_element_or_none(
                session,
                "type == 'XCUIElementTypeButton' AND visible == true AND "
                "(label == 'Cancel' OR label == '取消' OR label == 'Done' OR label == '完成' "
                "OR label == 'Add' OR label == '添加')",
            ) is None else None,
            "Native photo picker closes after selection",
        )
        return {
            "photoLabel": item.get("label", ""),
            "nativeBounds": {key: item.get(key) for key in ("x", "y", "width", "height")},
            "selectionConfirmed": True, "pickerClosed": True,
        }

    def _reveal_chat_message(
        self, session: Any, conversation_id: str, *,
        message_id: str | None = None, text: str | None = None,
    ) -> dict[str, Any] | None:
        """Position one exact message through the current conversation's UI."""
        self._text(conversation_id, "Chat reveal conversation ID")
        if (message_id is None) == (text is None):
            raise GateError("Chat reveal requires exactly one message ID or text")
        self._text(message_id if message_id is not None else text, "Chat reveal selector")
        observation = session.execute_script(
            """
const visible = node => !node.closest('[hidden], [inert]')
  && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
const viewports = Array.from(document.querySelectorAll('[data-message-viewport]')).filter(visible);
if (viewports.length > 1) return {failure: 'ambiguous-message-viewport'};
if (viewports.length === 0) return null;
const viewport = viewports[0];
const windows = Array.from(viewport.querySelectorAll('[data-window-surface]')).filter(visible);
if (windows.length > 1) return {failure: 'ambiguous-message-window'};
if (windows.length === 0) return null;
const window = windows[0];
const surface = window.getAttribute('data-window-surface');
if (![ `messages:friend:${arguments[0]}:`, `messages:group:${arguments[0]}:` ].includes(surface))
  return {failure: 'foreign-message-window'};
const rows = Array.from(window.querySelectorAll(
  arguments[1] === null ? '[data-message-ulid]'
    : `[data-message-ulid="${CSS.escape(arguments[1])}"]`
)).filter(row => visible(row) && (arguments[1] !== null
  || row.querySelector('.message-text')?.textContent === arguments[2]));
if (rows.length > 1) return {failure: 'ambiguous-received-message'};
if (rows.length === 0) {
  const controls = Array.from(window.querySelectorAll('.bounded-list-controls > button')).filter(visible);
  if (controls.length > 2) return {failure: 'ambiguous-latest-message-control'};
  if (controls.length !== 2) return null;
  const latest = controls[1];
  if (latest.disabled || latest.getAttribute('aria-disabled') === 'true') return null;
  latest.scrollIntoView({block: 'center', inline: 'nearest'});
  latest.click();
  return null;
}
const row = rows[0], rect = row.getBoundingClientRect(), bounds = viewport.getBoundingClientRect();
if (Math.min(rect.bottom, bounds.bottom) > Math.max(rect.top, bounds.top)
    && Math.min(rect.right, bounds.right) > Math.max(rect.left, bounds.left))
  return {visible: true, messageId: row.getAttribute('data-message-ulid')};
row.scrollIntoView({block: 'center', inline: 'nearest'});
return null;
""", conversation_id, message_id, text,
        )
        if isinstance(observation, Mapping) and observation.get("failure"):
            raise GateError(f"Chat message reveal failed: {observation['failure']}")
        if isinstance(observation, Mapping) and observation.get("visible") is True:
            return {"messageId": self._text(observation.get("messageId"), "Visible Chat message ID")}
        return None

    def _wait_received_media_message(
        self, session: Any, conversation_id: str, text: str,
    ) -> dict[str, Any]:
        def delivered() -> Mapping[str, Any] | None:
            session.call_action("messaging.reconcile")
            projection = self._mapping(session.call_action("messaging.projection.read"), "Media receiver projection")
            rows = projection.get("messages", {}).get(conversation_id, [])
            matches = [
                row for row in rows if isinstance(row, Mapping) and row.get("plaintext") == text
                and len(row.get("attachments", [])) == 1
            ]
            if len(matches) > 1:
                raise GateError("The Chat media message was delivered more than once")
            return matches[0] if matches else None

        message = dict(self._wait_for_value(delivered, "Actual Chat media receiver delivery"))
        message_id = self._text(message.get("messageId"), "Received Chat media message ID")

        self._wait_for_value(
            lambda: self._reveal_chat_message(session, conversation_id, message_id=message_id),
            "Exact received Chat media row is visible",
        )
        return message

    def _wait_chat_media(
        self, session: Any, attachment_id: str, media_tag: str,
    ) -> dict[str, Any]:
        return self._wait_for_value(
            lambda: session.execute_script(
                """
const row = Array.from(document.querySelectorAll(
  `[data-attachment-id="${CSS.escape(arguments[0])}"]`
)).find(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
const media = row?.querySelector(arguments[1]);
if (media instanceof HTMLImageElement && media.complete && media.naturalWidth > 0)
  return {decoded: true, naturalWidth: media.naturalWidth, naturalHeight: media.naturalHeight};
if (media instanceof HTMLAudioElement && media.readyState >= 1 && !media.error
    && Number.isFinite(media.duration) && media.duration > 0)
  return {decoded: true, durationSeconds: media.duration};
return null;
""", attachment_id, media_tag,
            ), f"Receiver's visible {media_tag} decodes the actual Chat attachment",
        )

    def _run_recorded_voice(
        self, *, artifacts: ArtifactSession, sender_session: Any, receiver_session: Any, conversation_id: str,
        journey_id: str, journey: MobileMessagingJourney,
    ) -> dict[str, Any]:
        text = f"recorded-voice-{journey_id}"
        self._wait_ui(sender_session, '[data-action-id="chat.composer.voice"]', "Visible Chat voice action")
        sender_session.execute_script(
            """
window.__peersChatVoiceActivation?.dispose();
const voiceSelector = '[data-action-id="chat.composer.voice"]';
const sample = () => {
  const button = Array.from(document.querySelectorAll(voiceSelector))
    .find(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
  if (!button) return null;
  const rect = button.getBoundingClientRect();
  const hit = document.elementFromPoint(
    rect.x + rect.width / 2, rect.y + rect.height / 2
  );
  return {
    x: rect.x, y: rect.y, width: rect.width, height: rect.height,
    disabled: button.disabled || button.getAttribute('aria-disabled') === 'true',
    pointerEvents: getComputedStyle(button).pointerEvents,
    hitAtCenter: button.contains(hit),
    hitTag: hit?.localName ?? null,
    hitAction: hit?.closest('[data-action-id]')?.getAttribute('data-action-id') ?? null,
    hitSurface: hit?.closest('[data-product-surface]')?.getAttribute('data-product-surface') ?? null,
  };
};
const controller = new AbortController();
const state = {initial: sample(), ready: null, events: []};
const timer = setTimeout(() => controller.abort(), 60000);
for (const type of ['touchstart', 'touchend', 'click']) document.addEventListener(type, event => {
  if (state.events.length >= 12) return;
  const point = event.changedTouches?.[0] ?? event;
  const action = event.target instanceof Element ? event.target.closest('[data-action-id]') : null;
  const target = event.target instanceof Element ? event.target : null;
  const hit = document.elementFromPoint(point.clientX, point.clientY);
  state.events.push({type, trusted: event.isTrusted, x: point.clientX, y: point.clientY,
    actionId: action?.getAttribute('data-action-id') ?? '',
    targetTag: target?.localName ?? null,
    targetClass: target?.getAttribute('class')?.slice(0, 200) ?? null,
    targetSurface: target?.closest('[data-product-surface]')?.getAttribute('data-product-surface') ?? null,
    hitTag: hit?.localName ?? null,
    hitClass: hit?.getAttribute('class')?.slice(0, 200) ?? null,
    sampleAtEvent: sample(),
    reachedVoice: action?.matches(voiceSelector) ?? false});
}, {capture: true, signal: controller.signal});
window.__peersChatVoiceActivation = {
  state, sample, dispose() {clearTimeout(timer); controller.abort();}
};
"""
        )
        base = f"mobile-simulator-social/chat/native-media/{journey_id}/voice"

        def recording() -> bool | None:
            sender_session.switch_to_native()
            self._accept_native_microphone_permission(sender_session)
            sender_session.switch_to_app_webview()
            return True if sender_session.execute_script(
                "return Array.from(document.querySelectorAll('[data-product-surface=\"chat.voice-recording\"]'))"
                ".some(node=>!node.closest('[hidden], [inert]')&&node.getClientRects().length>0);"
            ) else None

        try:
            self._write_chat_composer_draft(sender_session, text)
            journey._wait_for_mobile_write_admission(
                sender_session, "Native Chat voice sender", force_reconcile=True,
            )
            # Receiver delivery can precede sender adoption of the prior photo.
            # XCTest's enabled attribute does not cover DOM aria-disabled or
            # a recovery notice covering the button while admission settles.
            self._wait_for_value(
                lambda: sender_session.execute_script(
                    """
const probe = window.__peersChatVoiceActivation;
const sample = probe?.sample();
if (!sample || sample.disabled || !sample.hitAtCenter) return null;
probe.state.ready = sample;
return true;
"""
                ),
                "Chat voice control is enabled and reachable",
            )
            sender_session.switch_to_native()
            artifacts.write_bytes(
                f"{base}-before.xml", _redacted_markup(sender_session.get_page_source()),
                media_type="application/xml", role=f"mobile-chat-native-voice-entry/{journey_id}",
            )
            artifacts.write_bytes(
                f"{base}-before.png", sender_session.screenshot_bytes(),
                media_type="image/png", role=f"mobile-chat-native-voice-entry-screenshot/{journey_id}",
            )
            voice_button = self._wait_for_value(
                lambda: self._find_native_element_or_none(
                    sender_session,
                    "type == 'XCUIElementTypeButton' AND visible == true AND enabled == true "
                    "AND (label == 'Voice' OR label == '语音')",
                ), "Native Chat voice recording button",
            )
            sender_session.click_element(voice_button)
            self._wait_for_value(recording, "Real MediaRecorder reaches recording")
        finally:
            # Supporting input observations never replace recording or mask its
            # first failure; the probe owns no permission or recorder state.
            try:
                sender_session.switch_to_app_webview()
                activation = sender_session.execute_script(
                    """
const probe = window.__peersChatVoiceActivation;
const result = {...probe?.state, final: probe?.sample() ?? null};
probe?.dispose();
delete window.__peersChatVoiceActivation;
return result;
"""
                )
                artifacts.write_json(
                    f"{base}-activation.json", activation,
                    role=f"mobile-chat-native-voice-activation/{journey_id}",
                )
            except Exception:
                pass
        started = time.monotonic()
        self._wait_for_value(
            lambda: True if time.monotonic() - started >= 2 else None,
            "Capture at least two seconds of real microphone input",
        )
        self._click_ui(sender_session, '[data-action-id="chat.voice.finish"]', "Finish real microphone recording")
        draft = self._wait_for_value(
            lambda: sender_session.execute_script(
                """
const row = Array.from(document.querySelectorAll('[data-attachment-draft-state="ready"]')).find(
  node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0
);
const audio = row?.querySelector('audio');
return audio && audio.readyState >= 1 && !audio.error && audio.duration > 0
  ? {filename: row.getAttribute('data-attachment-filename'), durationSeconds: audio.duration} : null;
"""
            ), "Recorded voice becomes a playable native draft",
        )
        journey._wait_for_mobile_write_admission(sender_session, "Recorded Chat voice sender")
        self._click_ui(sender_session, '[data-action-id="chat.send-message"]', "Send actual recorded voice")

        message = self._wait_received_media_message(receiver_session, conversation_id, text)
        attachment = self._mapping(message["attachments"][0], "Recorded voice attachment")
        voice = self._mapping(attachment.get("voiceNote"), "Recorded voice metadata")
        if (attachment.get("filename") != draft.get("filename")
            or not str(attachment.get("mimeType", "")).startswith("audio/")
            or not isinstance(voice.get("durationMs"), (int, float))
            or voice["durationMs"] < 1000):
            raise GateError("Recorded voice receiver metadata does not match the actual capture")
        attachment_id = self._text(attachment.get("attachmentId"), "Recorded voice attachment ID")
        self._wait_for_value(
            lambda: True if journey._attachment_available(receiver_session, attachment_id) else None,
            "Receiver opens actual recorded voice bytes",
        )
        decoded = self._wait_chat_media(receiver_session, attachment_id, "audio")
        playback = receiver_session.execute_async_script(
            """
const done = arguments[arguments.length - 1];
const row = Array.from(document.querySelectorAll(
  `[data-attachment-id="${CSS.escape(arguments[0])}"]`
)).find(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
const audio = row?.querySelector('audio');
if (!audio) { done({started: false, error: 'missing-visible-audio'}); return; }
audio.play().then(() => done({started: true}), error => done({started: false, error: error.name}));
""", attachment_id,
        )
        if not isinstance(playback, Mapping) or playback.get("started") is not True:
            raise GateError(f"Receiver could not play the real voice attachment: {playback}")
        try:
            played = self._wait_for_value(
                lambda: receiver_session.execute_script(
                    """
const audio = Array.from(document.querySelectorAll(
  `[data-attachment-id="${CSS.escape(arguments[0])}"] audio`
)).find(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
return audio && !audio.error && audio.currentTime >= 0.1
  ? {played: true, currentTimeSeconds: audio.currentTime} : null;
""", attachment_id,
                ), "Receiver audio playback advances on the real recorded voice",
            )
        finally:
            receiver_session.execute_script(
                "document.querySelectorAll(`[data-attachment-id=\"${CSS.escape(arguments[0])}\"] audio`)"
                ".forEach(audio=>audio.pause());", attachment_id,
            )
        return {
            "draft": draft, "receiverMessageId": message["messageId"],
            "receiverDurationMs": voice["durationMs"], "receiverBytesOpened": True,
            "receiverDecoded": decoded, "receiverPlayback": played,
            "syntheticAudioInjected": False,
        }

    @staticmethod
    def _accept_native_microphone_permission(session: Any) -> None:
        try:
            buttons = session.execute_script("mobile: alert", {"action": "getButtons"})
        except DriverError as error:
            reason = str(error).lower()
            if any(message in reason for message in (
                "no such alert",
                "no alert is present",
                "an attempt was made to operate on a modal dialog when one was not open",
            )):
                return
            raise
        if not isinstance(buttons, list) or any(not isinstance(item, str) for item in buttons):
            raise DriverError("Native microphone permission alert has invalid buttons")
        if not buttons:
            return
        allow = next((label for label in buttons if label in ("Allow", "允许")), None)
        if allow is None:
            raise GateError("Unexpected system alert during microphone permission request")
        session.execute_script("mobile: alert", {"action": "accept", "buttonLabel": allow})

    def _clear_previous_recovery_media(
        self, session: Any, conversation_id: str, sources: list[dict[str, str]],
    ) -> dict[str, Any]:
        """Remove only abandoned Recovery fixtures through their existing UI owner."""
        script = """
const input = [...document.querySelectorAll('textarea.message-composer-input')]
  .find(n => !n.closest('[hidden], [inert]') && n.getClientRects().length > 0);
const frame = input?.closest('[data-navigation-frame]');
if (!frame || frame.getAttribute('data-navigation-frame') !==
    `detail:chat-conversation:${arguments[0]}`) return null;
return {text: input.value, stages: [...frame.querySelectorAll('[data-attachment-draft-id]')]
  .map(n => ({id: n.getAttribute('data-attachment-draft-id'),
    filename: n.getAttribute('data-attachment-filename'),
    state: n.getAttribute('data-attachment-draft-state')}))};
"""
        before = self._wait_for_value(
            lambda: session.execute_script(script, conversation_id),
            "Recovery media fixture scope",
        )
        rows = before.get("stages")
        if not isinstance(rows, list) or any(not isinstance(row, Mapping) for row in rows):
            raise GateError("Recovery media fixture stage inventory is invalid")
        wanted = {source["filename"] for source in sources}
        retained = [row for row in rows if row.get("filename") in wanted]
        if sorted(row.get("filename", "") for row in retained) != sorted(wanted):
            raise GateError("Recovery media fixture lacks its exact current sources")
        previous = [row for row in rows if row.get("filename") not in wanted]
        for row in previous:
            if (
                not re.fullmatch(r"recovery-[0-9a-f]{12}\.(txt|wav)", str(row.get("filename", "")))
                or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", str(row.get("id", "")))
                or row.get("state") not in {"ready", "failed"}
            ):
                raise GateError("Recovery media fixture contains an unrelated or active attachment")
        if len({row.get("id") for row in rows}) != len(rows):
            raise GateError("Recovery media fixture stage identities are ambiguous")
        if not previous:
            return {"removedPreviousStageCount": 0, "retainedStageCount": len(retained)}
        drafts_before = session.call_action("reliability.draft.read")
        if not isinstance(drafts_before, list):
            raise GateError("Recovery media fixture durable draft inventory is invalid")
        for row in previous:
            self._click_ui(
                session, f'[data-action-id="chat.attachment.remove.{row["id"]}"]',
                "Remove exact abandoned Recovery fixture",
            )
        after = self._wait_for_value(
            lambda: value if (
                isinstance(value := session.execute_script(script, conversation_id), Mapping)
                and value.get("stages") == retained
            ) else None,
            "Recovery media fixture retains exactly the current sources",
        )
        drafts_after = session.call_action("reliability.draft.read")
        if not isinstance(drafts_after, list) or after.get("text") != before.get("text"):
            raise GateError("Recovery media fixture cleanup changed its composer text")
        unrelated = lambda drafts: [
            row for row in drafts if row.get("targetId") != conversation_id
        ]
        if unrelated(drafts_after) != unrelated(drafts_before):
            raise GateError("Recovery media fixture cleanup changed an unrelated durable draft")
        return {
            "removedPreviousStageCount": len(previous), "retainedStageCount": len(retained),
            "composerTextRetained": True, "unrelatedDraftsRetained": True,
        }

    def _select_recovery_media_files(
        self, session: Any, journey_id: str,
    ) -> list[dict[str, str]]:
        """Use the real file input; this does not claim native picker interaction."""
        sources = [
            {
                "filename": f"recovery-{journey_id}.txt", "mimeType": "text/plain",
                "bytesBase64": base64.b64encode(f"Retained draft {journey_id}\n".encode()).decode(),
            },
            {
                "filename": f"recovery-{journey_id}.wav", "mimeType": "audio/wav",
                "bytesBase64": base64.b64encode(
                    (REPO_ROOT / "apps/mobile/public/acceptance-voice-preview.wav").read_bytes()
                ).decode(),
            },
        ]
        selected = self._wait_for_value(
            lambda: session.execute_script(
                """
const input = Array.from(document.querySelectorAll('input[type="file"][multiple]'))
  .find(node => !node.closest('[hidden]'));
if (!input) return null;
const transfer = new DataTransfer();
for (const source of arguments[0]) {
  const bytes = Uint8Array.from(atob(source.bytesBase64), char => char.charCodeAt(0));
  transfer.items.add(new File([bytes], source.filename, {type: source.mimeType}));
}
input.files = transfer.files;
input.dispatchEvent(new Event('change', {bubbles: true}));
return {selected: transfer.files.length};
""", sources,
            ), "Select media through the Chat file input",
        )
        if selected.get("selected") != len(sources):
            raise GateError("Chat media input did not select every fixture source")
        return [{"filename": row["filename"], "mimeType": row["mimeType"]} for row in sources]

    def _run_notification_ui(
        self, session: Any, *, comment_id: str, post_id: str,
        expected_comment_ids: set[str],
    ) -> dict[str, Any]:
        def notification() -> dict[str, Any] | None:
            session.call_action("social.reconcile")
            projection = self._mapping(
                session.call_action("social.projection.read"), "Notification owner projection"
            )
            rows = projection.get("notifications", [])
            return next((
                dict(row) for row in rows if isinstance(row, Mapping)
                and row.get("targetId") == comment_id and row.get("status") == 1
            ), None)

        observed = self._wait_for_value(notification, "Receiver's durable comment-mention notification")
        notification_id = self._text(observed.get("id"), "Notification ID")
        session.call_action(
            "navigation.apply", {"kind": "primary", "routeId": "tab:settings"}
        )
        self._click_ui(session, '[data-action-id="me.notifications"]', "Open the notification center")
        selector = f'[data-notification-id="{notification_id}"]'
        self._wait_ui(session, selector, "Receiver notification displayed")
        before_page = self._mapping(session.call_action("social.projection.read"), "First notification page")
        first_page = before_page.get("notifications", [])
        if not isinstance(first_page, list) or len(first_page) >= len(expected_comment_ids):
            raise GateError("Notification pagination did not begin with a bounded first page")
        self._click_ui(
            session, '[data-action-id="mobile-notifications-load-more"]',
            "Load the next real notification page",
        )

        def loaded_page() -> dict[str, Any] | None:
            projection = self._mapping(session.call_action("social.projection.read"), "Loaded notification window")
            rows = projection.get("notifications", [])
            targets = {row.get("targetId") for row in rows if isinstance(row, Mapping)}
            return {"retainedCount": len(rows)} if expected_comment_ids.issubset(targets) else None

        pagination = self._wait_for_value(loaded_page, "Every real notification appears after pagination")
        self._click_ui(session, f'[data-action-id="notification.open.{notification_id}"]',
            "Open the mentioned comment from its real notification")
        def mentioned_route() -> Mapping[str, Any] | None:
            value = self._mapping(session.call_action("navigation.snapshot"), "Mention target route")
            return value if any(
                post_id in key and comment_id in key for key in value.get("detailKeys", [])
            ) else None

        route = self._wait_for_value(mentioned_route, "Mention notification opens its original post and comment")
        session.call_action(
            "navigation.apply", {"kind": "primary", "routeId": "tab:settings"}
        )
        self._click_ui(session, '[data-action-id="me.notifications"]', "Reopen notification center after read")
        read = self._wait_for_value(
            lambda: session.execute_script(
                """
const row = document.querySelector(arguments[0]);
return row?.getAttribute('data-unread') === 'false'
  ? {notificationId: row.getAttribute('data-notification-id'), unread: false} : null;
""", selector,
            ), "Authoritative notification readback in the real overlay",
        )
        self._click_ui(
            session, '[data-action-id="mobile-notifications-mark-all-read"]',
            "Mark all real notifications read",
        )

        def all_read() -> dict[str, Any] | None:
            projection = self._mapping(session.call_action("social.projection.read"), "All-read notification owner window")
            rows = [row for row in projection.get("notifications", [])
                    if isinstance(row, Mapping) and row.get("targetId") in expected_comment_ids]
            return {"readCount": len(rows)} if (
                len(rows) == len(expected_comment_ids) and all(row.get("status") != 1 for row in rows)
            ) else None

        all_read_result = self._wait_for_value(all_read, "All-read retains the complete paginated window")
        restart = self._restart_ios_application(session, force_kill=False)
        self._require_runtime_graph_ready(session, "Notification native restart")
        session.call_action("navigation.apply", {"kind": "primary", "routeId": "tab:settings"})
        self._click_ui(session, '[data-action-id="me.notifications"]', "Reopen notifications after native restart")
        self._wait_ui(session, '[data-action-id="mobile-notifications-load-more"]', "Unread state readback page")
        self._click_ui(session, '[data-action-id="mobile-notifications-load-more"]', "Read back the next persisted notification page")
        persisted_read = self._wait_for_value(all_read, "All-read survives native restart on both pages")
        self._click_ui(
            session, f'[data-action-id="notification.delete.{notification_id}"]',
            "Delete the read notification",
        )
        self._wait_ui_absent(session, selector, "Deleted notification absent from overlay")

        def deleted() -> dict[str, Any] | None:
            session.call_action("social.reconcile")
            projection = self._mapping(
                session.call_action("social.projection.read"), "Notification deletion readback"
            )
            rows = projection.get("notifications")
            return {"notificationId": notification_id, "ownerRowAbsent": True} if (
                isinstance(rows, list) and all(
                    not isinstance(row, Mapping) or row.get("id") != notification_id
                    for row in rows
                )
            ) else None

        deletion = self._wait_for_value(deleted, "Notification deletion survives owner refresh")
        session.call_action(
            "navigation.apply", {"kind": "primary", "routeId": "tab:chat"}
        )
        return {
            "read": read, "allRead": all_read_result, "pagination": pagination,
            "nativeRestart": restart, "persistedRead": persisted_read,
            "delete": deletion, "navigation": route, "fixtureStateInjected": False,
        }

    @staticmethod
    def _recovery_audio_play_target(
        markup: str, filename: str,
    ) -> tuple[str, dict[str, float]]:
        if re.fullmatch(r"recovery-[0-9a-f]{12}\.wav", filename) is None:
            raise GateError("Native Recovery playback requires the exact fixture filename")
        try:
            tree = ElementTree.fromstring(markup)
        except ElementTree.ParseError as error:
            raise GateError("Native Recovery playback tree is invalid") from error
        if not any(
            node.get("type") == "XCUIElementTypeApplication"
            for node in tree.iter()
        ):
            raise GateError("Native Recovery playback application tree is missing")
        parents = {child: node for node in tree.iter() for child in node}
        controls = []
        for node in tree.iter():
            if not (
                node.get("type") == "XCUIElementTypeButton"
                and node.get("name") == "Play"
                and node.get("visible") == "true"
                and node.get("enabled") == "true"
            ):
                continue
            ancestor = parents.get(node)
            while ancestor is not None:
                if (
                    ancestor.get("type") == "XCUIElementTypeOther"
                    and ancestor.get("name", "").startswith(filename + ",")
                ):
                    controls.append(node)
                    break
                ancestor = parents.get(ancestor)
        if len(controls) != 1:
            raise GateError(
                "Exact native Recovery fixture Play control is not unique: "
                f"matched {len(controls)} visible enabled controls"
            )
        try:
            width, height = (float(controls[0].get(key, "0")) for key in ("width", "height"))
        except ValueError as error:
            raise GateError("Native Recovery Play bounds are invalid") from error
        if not (0 < width < 10000 and 0 < height < 10000):
            raise GateError("Native Recovery Play bounds are invalid")
        selector = (
            f'**/XCUIElementTypeOther[`name BEGINSWITH "{filename},"`]'
            '/**/XCUIElementTypeButton[`name == "Play" AND visible == true AND enabled == true`]'
        )
        return selector, {"x": width / 2, "y": height / 2}

    def _play_recovery_audio_preview(
        self, session: Any, sources: list[dict[str, str]],
    ) -> dict[str, Any]:
        audio_sources = [row for row in sources if row["mimeType"].startswith("audio/")]
        if len(audio_sources) != 1:
            raise GateError("Recovery playback requires one exact native audio fixture")
        filename = audio_sources[0]["filename"]
        if re.fullmatch(r"recovery-[0-9a-f]{12}\.wav", filename) is None:
            raise GateError("Native Recovery playback requires the exact fixture filename")
        read_audio = """
const rows = Array.from(document.querySelectorAll('[data-attachment-draft-id]'))
  .filter(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
const matches = arguments[0].map(source => rows.filter(row =>
  row.getAttribute('data-attachment-filename') === source.filename));
const index = arguments[0].findIndex(source => source.mimeType.startsWith('audio/'));
const row = matches[index]?.length === 1 ? matches[index][0] : null;
const audio = row?.querySelector('audio');
return {
  matchCounts: matches.map(found => found.length),
  stagesReady: matches.every(found => found.length === 1 &&
    found[0].getAttribute('data-attachment-draft-state') === 'ready'),
  stageId: row?.getAttribute('data-attachment-draft-id') ?? null,
  audioPresent: Boolean(audio), errorCode: audio?.error?.code ?? null,
  readyState: audio?.readyState ?? null,
  currentTimeSeconds: audio?.currentTime ?? null,
  durationSeconds: audio && Number.isFinite(audio.duration) ? audio.duration : null,
};
"""

        def read() -> Mapping[str, Any]:
            value = self._mapping(
                session.execute_script(read_audio, sources), "Recovery fixture audio",
            )
            if any(count > 1 for count in value.get("matchCounts", [])):
                raise GateError("Requested Recovery media fixture is duplicated")
            if value.get("errorCode") is not None:
                raise GateError("Requested Recovery audio preview has a media error")
            return value

        def staged() -> Mapping[str, Any] | None:
            value = read()
            return value if (
                value.get("stagesReady") is True and value.get("audioPresent") is True
                and value.get("stageId")
            ) else None

        before = self._wait_for_value(
            staged,
            "Exact ready Recovery media stages before native playback",
        )
        # WKWebView may wait for native playback before decoding this preview.
        # Operate the fixture's real control before waiting for its metadata.
        try:
            session.switch_to_native()
            selector, point = self._recovery_audio_play_target(session.get_page_source(), filename)
            # WebKit audio controls are virtual accessibility elements. Use
            # their observed center, as with the native PhotoKit grid.
            session.execute_script("mobile: tap", {
                "elementId": session.find_element("-ios class chain", selector), **point,
            })
        finally:
            session.switch_to_app_webview()

        def played() -> dict[str, Any] | None:
            value = read()
            if value.get("stageId") != before["stageId"]:
                raise GateError("Native Recovery playback changed the requested draft identity")
            position = value.get("currentTimeSeconds")
            duration = value.get("durationSeconds")
            if not (
                value.get("stagesReady") is True
                and value.get("audioPresent") is True
                and isinstance(value.get("readyState"), (int, float))
                and value["readyState"] >= 1
                and isinstance(duration, (int, float)) and duration > 0
                and isinstance(position, (int, float)) and position >= 0.1
                and position != before.get("currentTimeSeconds")
            ):
                return None
            return {
                "nativeControlUsed": True, "playbackAdvanced": True,
                "currentTimeSeconds": position, "durationSeconds": duration,
            }

        return self._wait_for_value(
            played, "Exact Recovery audio preview metadata and real native playback",
        )

    def _wait_for_composer_media(
        self, session: Any, sources: list[dict[str, str]],
        *, play_preview: bool = False,
    ) -> dict[str, Any]:
        playback = self._play_recovery_audio_preview(session, sources) if play_preview else None
        observed: dict[str, Any] = {}

        def ready_media() -> dict[str, Any] | None:
            value = session.execute_script(
                """
const rows = Array.from(document.querySelectorAll('[data-attachment-draft-id]'))
  .filter(node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0);
const matches = arguments[0].map(source => rows.filter(row =>
  row.getAttribute('data-attachment-filename') === source.filename));
const requestedRows = matches.map(found => found.length === 1 ? found[0] : null);
const ready = requestedRows.every(row =>
  row && row.getAttribute('data-attachment-draft-state') === 'ready');
const requestedAudio = arguments[0].flatMap((source, index) =>
  source.mimeType.startsWith('audio/') ? [requestedRows[index]?.querySelector('audio')] : []);
const audio = requestedAudio[0];
return {
  ready: Boolean(ready && requestedAudio.length > 0 &&
    requestedAudio.every(item => item && item.readyState >= 1 && !item.error)),
  readyCount: requestedRows.filter(Boolean).length,
  filenames: requestedRows.filter(Boolean).map(row => row.getAttribute('data-attachment-filename')),
  draftStates: requestedRows.map(row => row?.getAttribute('data-attachment-draft-state') ?? null),
  audioPresent: Boolean(audio),
  audioReadyState: audio?.readyState ?? null,
  audioNetworkState: audio?.networkState ?? null,
  audioErrorCode: audio?.error?.code ?? null,
  audioStates: requestedAudio.map(item => ({
    present: Boolean(item), readyState: item?.readyState ?? null,
    networkState: item?.networkState ?? null, errorCode: item?.error?.code ?? null,
  })),
};
""", sources,
            )
            if not isinstance(value, Mapping):
                raise GateError("Composer media readiness observation has an invalid shape")
            observed.update({
                key: value.get(key) for key in (
                    "readyCount", "draftStates", "audioPresent", "audioReadyState",
                    "audioNetworkState", "audioErrorCode", "audioStates",
                )
            })
            if value.get("ready") is not True:
                return None
            return {
                "readyCount": value["readyCount"],
                "filenames": value["filenames"],
                "audioMetadataLoaded": True,
            }

        try:
            result = self._wait_for_value(
                ready_media, "Native-restored media drafts and playable audio preview",
            )
            if playback is not None:
                result["audioPlayback"] = playback
            return result
        except GateError as error:
            raise GateError(
                f"{error}; native media readiness={json.dumps(observed, sort_keys=True)}"
            ) from error

    @staticmethod
    def _verify_build_identity(
        session: Any,
        expected: Mapping[str, Any],
        label: str,
    ) -> dict[str, Any]:
        value = SimulatorSocialGate._mapping(
            session.call_action("build.identity"),
            label,
        )
        identity = SimulatorSocialGate._mapping(
            value.get("identity"),
            f"{label} payload",
        )
        digest = value.get("embeddedIdentitySha256")
        if identity != dict(expected) or not (
            isinstance(digest, str)
            and len(digest) == 71
            and digest.startswith("sha256:")
            and all(character in "0123456789abcdef" for character in digest[7:])
        ):
            raise GateError(f"{label} does not match the provisioned build")
        return value

    @staticmethod
    def _restart_ios_application(
        session: Any,
        *,
        force_kill: bool,
    ) -> dict[str, Any]:
        if session.platform != "ios":
            raise GateError("Mobile process recovery requires an iOS Simulator")
        session.switch_to_native()
        before = SimulatorSocialGate._mapping(
            session.execute_script("mobile: activeAppInfo"),
            "iOS process identity before restart",
        )
        before_pid = before.get("pid")
        if not isinstance(before_pid, int) or before_pid <= 0:
            raise GateError("iOS process identity before restart is unavailable")
        if force_kill:
            try:
                os.kill(before_pid, signal.SIGKILL)
            except OSError as error:
                raise GateError(
                    f"iOS Simulator SIGKILL failed: "
                    f"{redact_text(str(error))}"
                ) from error
        else:
            session.execute_script(
                "mobile: terminateApp",
                {"bundleId": session.build.application_id},
            )
        time.sleep(1)
        session.execute_script(
            "mobile: activateApp",
            {"bundleId": session.build.application_id},
        )
        session.reconnect_after_runtime_relaunch()
        session.wait_for_ready()
        session.switch_to_native()
        after = SimulatorSocialGate._mapping(
            session.execute_script("mobile: activeAppInfo"),
            "iOS process identity after restart",
        )
        after_pid = after.get("pid")
        if (
            not isinstance(after_pid, int)
            or after_pid <= 0
            or after_pid == before_pid
        ):
            raise GateError("iOS process identity did not change after restart")
        session.switch_to_app_webview()
        session.require_harness(list(RECOVERY_RELAUNCH_ACTIONS))
        return {
            "mode": "sigkill" if force_kill else "terminate",
            "signal": "SIGKILL" if force_kill else None,
            "beforePid": before_pid,
            "afterPid": after_pid,
            "restored": True,
        }

    @staticmethod
    def _open_chat_conversation(
        session: Any,
        conversation_id: str,
        *,
        kind: str = "direct",
    ) -> None:
        if kind not in {"direct", "group"}:
            raise GateError(f"Unknown Chat conversation kind: {kind}")
        session.call_action(
            "navigation.apply",
            {"kind": "primary", "routeId": "tab:chat"},
        )
        session.call_action(
            "navigation.apply",
            {
                "kind": "detail.push",
                "route": {
                    "routeId": "detail:group-conversation" if kind == "group" else "detail:chat-conversation",
                    "groupUlid" if kind == "group" else "sessionUlid": conversation_id,
                },
            },
        )
        route_id = "detail:group-conversation" if kind == "group" else "detail:chat-conversation"
        SimulatorSocialGate._wait_for_value(
            lambda: session.execute_script("""
const visible = n => !n.closest('[hidden],[inert]') && n.getClientRects().length > 0
  && getComputedStyle(n).visibility !== 'hidden';
const frames = Array.from(document.querySelectorAll(
  `[data-navigation-frame="${CSS.escape(arguments[0])}"]`
)).filter(n => visible(n) && n.getAttribute('data-navigation-active') === 'true');
if (frames.length !== 1) return null;
const inputs = Array.from(frames[0].querySelectorAll('textarea.message-composer-input')).filter(visible);
return inputs.length === 1 ? true : null;
""", f"{route_id}:{conversation_id}"),
            "Exact Chat conversation and composer are mounted",
        )

    def _write_chat_composer_draft(
        self,
        session: Any,
        text: str,
    ) -> None:
        key = f"__peersChatComposerDraft{time.time_ns()}"

        def start() -> None:
            started = session.execute_script(DOM_TARGET + """
const key = arguments[0], expected = arguments[1];
const result = {state: 'pending'};
window[key] = result;
const done = value => {
  if (window[key] === result && result.state === 'pending') {
    result.state = 'done'; result.value = value;
  }
};
const fail = error => {
  if (window[key] === result && result.state === 'pending') {
    result.state = 'error'; result.error = String(error && error.message || error);
  }
};
try {
const input = uniqueDOMTarget('textarea.message-composer-input', {action: 'write', allowScroll: true});
if (!(input instanceof HTMLTextAreaElement)) { done(null); return true; }
const setter = Object.getOwnPropertyDescriptor(
  HTMLTextAreaElement.prototype,
  'value'
)?.set;
if (!setter) { done(null); return true; }
setter.call(input, expected);
input.dispatchEvent(new Event('input', { bubbles: true }));
requestAnimationFrame(() => { try { requestAnimationFrame(() => { try {
  done(domTarget(input, {action: 'write'}) && input.value === expected ? input.value : null);
} catch (error) { fail(error); } }); } catch (error) { fail(error); } });
} catch (error) { fail(error); }
return true;
""", key, text)
            if started is not True:
                raise GateError("Chat composer draft write did not start")

        def read() -> str | None:
            result = self._mapping(
                session.execute_script(DOM_TARGET + """
return window[arguments[0]] && (result => {
  if (result.state !== 'done' || typeof result.value !== 'string') return result;
  const input = uniqueDOMTarget('textarea.message-composer-input', {action: 'write'});
  return {...result, value: input instanceof HTMLTextAreaElement && input.isConnected
    ? input.value : null};
})(window[arguments[0]]);
""".strip(), key),
                "Chat composer draft write",
            )
            if result.get("state") == "pending":
                return None
            if result.get("state") == "error":
                raise GateError(
                    "Chat composer draft write failed: "
                    + redact_text(str(result.get("error")))
                )
            if result.get("state") != "done" or (
                result.get("value") is not None and not isinstance(result.get("value"), str)
            ) or "value" not in result:
                raise GateError("Chat composer draft write returned an invalid result")
            if result["value"] == text:
                return text
            start()
            return None

        try:
            start()
            result = self._wait_for_value(read, "Chat composer input")
            if result != text:
                raise GateError("Chat composer did not retain the entered draft")
        finally:
            if session.execute_script("delete window[arguments[0]]; return true;", key) is not True:
                raise GateError("Chat composer draft slot cleanup failed")

    @staticmethod
    def _read_chat_drafts(
        session: Any,
        conversation_id: str,
    ) -> list[dict[str, Any]] | None:
        value = session.call_action(
            "reliability.draft.read",
            {"kind": "chat", "targetId": conversation_id},
        )
        if not isinstance(value, list):
            raise GateError("Chat draft readback must return a list")
        drafts = [
            dict(item) for item in value if isinstance(item, Mapping)
        ]
        return drafts if len(drafts) == 1 else None

    def _wait_for_chat_ui_state(
        self,
        session: Any,
        *,
        message_id: str,
        message_text: str,
        draft_text: str,
        label: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            value = session.execute_script(
                """
const visible = node => !node.closest('[hidden], [inert]') && node.getClientRects().length > 0;
const message = Array.from(document.querySelectorAll(
  `[data-message-ulid="${CSS.escape(arguments[0])}"] .message-text`
)).find(visible);
const composer = Array.from(document.querySelectorAll('textarea.message-composer-input')).find(visible);
return {
  messageVisible: Boolean(message && message.textContent === arguments[1]),
  draftVisible: Boolean(
    composer instanceof HTMLTextAreaElement
      && composer.value === arguments[2]
  ),
};
""",
                message_id,
                message_text,
                draft_text,
            )
            if (
                isinstance(value, Mapping)
                and value.get("messageVisible") is True
                and value.get("draftVisible") is True
            ):
                return dict(value)
            return None

        return self._wait_for_value(read, label)

    def _await_route_attestation_renewal(
        self,
        session: Any,
        *,
        keepalive_session: Any | None = None,
        keepalive_actor: MessagingActor | None = None,
    ) -> dict[str, Any]:
        if (keepalive_session is None) != (keepalive_actor is None):
            raise GateError(
                "route renewal keepalive requires both session and Actor"
            )
        before = self._active_route_identity(
            session.call_action("station.route.snapshot"),
        )
        initial_expiry = before["attestationExpiresAtUnixMs"]
        if initial_expiry <= int(time.time() * 1000):
            raise GateError("active Station route attestation is already expired")
        started = time.monotonic()
        deadline = started + ROUTE_RENEWAL_TIMEOUT_SECONDS
        next_keepalive = started + 60.0
        latest = before
        # Bounded trace of the route identity the gate actually observed. The
        # renewal timer is lazy and expiry-driven, so a timeout without this
        # evidence cannot distinguish a missing attestation expiry from a
        # routeRevision that never advances. Record only state changes to keep
        # the artifact compact across the long wait. This stays clock-free so
        # it does not perturb the surrounding poll timing.
        observations: list[dict[str, Any]] = []
        observation_index = 0

        def record(snapshot: Mapping[str, Any]) -> None:
            nonlocal observation_index
            point = {
                "index": observation_index,
                "routeRevision": snapshot["routeRevision"],
                "attestationExpiresAtUnixMs": snapshot[
                    "attestationExpiresAtUnixMs"
                ],
                "health": snapshot["health"],
            }
            observation_index += 1
            previous = observations[-1] if observations else None
            if (
                previous is None
                or previous["routeRevision"] != point["routeRevision"]
                or previous["attestationExpiresAtUnixMs"]
                != point["attestationExpiresAtUnixMs"]
                or previous["health"] != point["health"]
            ):
                observations.append(point)

        record(before)
        while time.monotonic() < deadline:
            if (
                keepalive_session is not None
                and keepalive_actor is not None
                and time.monotonic() >= next_keepalive
            ):
                keepalive = self._mapping(
                    keepalive_session.call_action("getRealtimeDevice"),
                    "route renewal receiver keepalive",
                )
                if (
                    keepalive.get("active") is not True
                    or keepalive.get("actorPtid") != keepalive_actor.ptid
                ):
                    raise GateError(
                        "route renewal receiver runtime became unavailable"
                    )
                next_keepalive = time.monotonic() + 60.0
            latest = self._active_route_identity(
                session.call_action("station.route.snapshot"),
            )
            record(latest)
            if (
                latest["stationPeerId"] != before["stationPeerId"]
                or latest["routeId"] != before["routeId"]
                or latest["routeGeneration"] != before["routeGeneration"]
            ):
                raise GateError(
                    "Station route identity changed during attestation renewal"
                )
            now_ms = int(time.time() * 1000)
            if (
                now_ms > initial_expiry
                and latest["attestationExpiresAtUnixMs"] > initial_expiry
                and latest["health"] == "available"
            ):
                # Same-route attestation renewal preserves routeRevision by
                # contract (see station_route.rs renew_route_with); the
                # revision only advances on failover/retirement. Renewal is
                # proven by the fresh expiry while route identity stays stable.
                return {
                    "stationPeerId": before["stationPeerId"],
                    "routeId": before["routeId"],
                    "routeGeneration": before["routeGeneration"],
                    "beforeRouteRevision": before["routeRevision"],
                    "afterRouteRevision": latest["routeRevision"],
                    "routeRevisionStable": (
                        latest["routeRevision"] == before["routeRevision"]
                    ),
                    "beforeExpiresAtUnixMs": initial_expiry,
                    "afterExpiresAtUnixMs": (
                        latest["attestationExpiresAtUnixMs"]
                    ),
                    "elapsedMs": int((time.monotonic() - started) * 1000),
                    "crossedPriorExpiry": True,
                    "routeObservations": list(observations),
                }
            time.sleep(1)
        raise GateError(
            "Station route attestation did not renew across its prior expiry; "
            f"observed route states={json.dumps(observations, ensure_ascii=False)}"
        )

    @staticmethod
    def _active_route_identity(value: Any) -> dict[str, Any]:
        snapshot = SimulatorSocialGate._mapping(
            value,
            "Station route snapshot",
        )
        station_peer_id = SimulatorSocialGate._text(
            snapshot.get("activeStationPeerId"),
            "active Station peer ID",
        )
        entries = snapshot.get("entries")
        entry = next(
            (
                item
                for item in entries
                if isinstance(item, Mapping)
                and item.get("stationPeerId") == station_peer_id
            ),
            None,
        ) if isinstance(entries, list) else None
        if not isinstance(entry, Mapping):
            raise GateError("active Station route entry is unavailable")
        route_id = SimulatorSocialGate._text(
            entry.get("activeRouteId"),
            "active Station route ID",
        )
        routes = entry.get("routes")
        route = next(
            (
                item
                for item in routes
                if isinstance(item, Mapping)
                and item.get("routeId") == route_id
            ),
            None,
        ) if isinstance(routes, list) else None
        if not isinstance(route, Mapping):
            raise GateError("active Station route is unavailable")
        route_generation = route.get("routeGeneration")
        route_revision = entry.get("routeRevision")
        expiry = route.get("attestationExpiresAtUnixMs")
        if (
            not isinstance(route_generation, int)
            or route_generation <= 0
            or not isinstance(route_revision, int)
            or route_revision <= 0
            or not isinstance(expiry, int)
            or expiry <= 0
        ):
            raise GateError("active Station route identity is incomplete")
        return {
            "stationPeerId": station_peer_id,
            "routeId": route_id,
            "routeGeneration": route_generation,
            "routeRevision": route_revision,
            "attestationExpiresAtUnixMs": expiry,
            "health": route.get("health"),
        }

    def _wait_for_route_retry_surface(
        self,
        session: Any,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + 30.0
        last: dict[str, Any] = {}
        while time.monotonic() < deadline:
            value = session.execute_script(
                """
const unavailable = document.querySelector(
  '[data-acceptance-id="mobile-route-unavailable"]'
);
const retry = document.querySelector(
  '[data-acceptance-id="mobile-route-retry"]'
);
return {
  unavailable: Boolean(unavailable),
  retryVisible: Boolean(retry),
  routeState: unavailable?.getAttribute('data-route-state') || '',
  runtimeStatus: unavailable?.getAttribute('data-runtime-status') || '',
};
"""
            )
            last = dict(value) if isinstance(value, Mapping) else {}
            if (
                last.get("unavailable") is True
                and last.get("retryVisible") is True
            ):
                return last
            time.sleep(0.25)
        runtime_states: list[str] = []
        phase = "<unavailable>"
        try:
            readiness = self._mapping(
                session.call_action(
                    "lifecycle.waitReady",
                    {"includeDiagnostics": True},
                ),
                "Station outage lifecycle readiness",
            )
            phase = str(readiness.get("phase") or "<missing>")
            runtimes = readiness.get("runtimes")
            if isinstance(runtimes, list):
                runtime_states = sorted(
                    f"{runtime.get('id')}={runtime.get('status')}"
                    for runtime in runtimes
                    if isinstance(runtime, Mapping)
                    and isinstance(runtime.get("id"), str)
                )
        except (DriverError, GateError):
            pass
        raise GateError(
            "Mobile route recovery surface during Station outage did not "
            "converge: "
            f"unavailable={last.get('unavailable')}, "
            f"retryVisible={last.get('retryVisible')}, "
            f"routeState={last.get('routeState')}, "
            f"runtimeStatus={last.get('runtimeStatus')}, "
            f"phase={phase}, "
            f"runtimes={','.join(runtime_states) or '<none>'}"
        )

    def _find_route_retry_after_outage(
        self,
        session: Any,
    ) -> str | None:
        """Return the route Retry control, or None when the app auto-recovered.

        The MobileRouteBoundary only renders the Retry control while a runtime
        stays failed/suspended. Once the Station is reachable again the client
        can reconnect on its own, which legitimately dismisses the control. We
        therefore accept a missing control only after positively confirming the
        runtime graph recovered; a still-failed runtime remains a convergence
        failure instead of silently skipping the manual retry.
        """
        selector = '[data-acceptance-id="mobile-route-retry"]'
        deadline = time.monotonic() + 30.0
        while time.monotonic() < deadline:
            element = self._find_element_or_none(session, selector)
            if element is not None:
                return element
            time.sleep(0.25)
        readiness = self._mapping(
            session.call_action(
                "lifecycle.waitReady",
                {"includeDiagnostics": True},
            ),
            "Station outage post-restart readiness",
        )
        recovered = readiness.get("phase") == "ACTIVE" and all(
            isinstance(runtime, Mapping)
            and runtime.get("status") == "ready"
            for runtime in readiness.get("runtimes", [])
            if isinstance(runtime, Mapping)
        )
        if recovered:
            return None
        raise GateError(
            "Mobile route Retry control did not converge and the client did "
            f"not auto-recover: phase={readiness.get('phase')}"
        )

    @staticmethod
    def _find_native_photo_cancel(session: Any) -> str | None:
        try:
            return session.find_element(
                "xpath",
                "//XCUIElementTypeButton[(@label='Cancel' or @label='取消') "
                "and @visible='true' and @enabled='true' "
                "and not(ancestor::XCUIElementTypeWebView)]",
            )
        except DriverError:
            return None

    @staticmethod
    def _find_native_element_or_none(session: Any, predicate: str) -> str | None:
        try:
            return session.find_element("-ios predicate string", predicate)
        except DriverError:
            return None

    @staticmethod
    def _find_element_or_none(
        session: Any,
        selector: str,
    ) -> str | None:
        try:
            return session.find_element("css selector", selector)
        except DriverError:
            return None

    def _restart_source_bound_station(
        self,
        *,
        during_outage: Callable[[], None],
    ) -> dict[str, Any]:
        if self._parent_runtime is not None:
            invoke = self._parent_runtime.invoke_recovery_dependency
        else:
            invoke = self._child_outage_invoke()
        return self._run_station_outage(invoke, during_outage)

    def _child_outage_invoke(self) -> Callable[..., Any]:
        if self.capability_client is None:
            self.capability_client = EphemeralGateClient.from_environment()
        client = self.capability_client
        if client is None:
            raise GateError(
                "Mobile Station outage capability is unavailable"
            )
        return client.invoke

    def _run_station_outage(
        self, invoke: Callable[..., Any], during_outage: Callable[[], None],
    ) -> dict[str, Any]:
        callback_error: BaseException | None = None
        try:
            stopped = invoke(
                MOBILE_STATION_OUTAGE_CAPABILITY_ID,
                "stop",
                {},
                timeout_seconds=30,
            )
            try:
                during_outage()
            except BaseException as error:
                callback_error = error
            restored = invoke(
                MOBILE_STATION_OUTAGE_CAPABILITY_ID,
                "start",
                {},
                timeout_seconds=STATION_RESTART_TIMEOUT_SECONDS,
            )
        except (ProvisioningError, OSError) as error:
            raise GateError(
                f"Station outage capability failed: "
                f"{redact_text(str(error))}"
            ) from error
        if (
            stopped.get("stopped") is not True
            or restored.get("restored") is not True
            or stopped.get("containerId") != restored.get("containerId")
            or stopped.get("sourceCommit") != restored.get("sourceCommit")
            or stopped.get("buildCommit") != restored.get("buildCommit")
        ):
            raise GateError(
                "Station outage capability returned inconsistent evidence"
            )
        if callback_error is not None:
            raise callback_error
        return {
            **dict(restored),
            "outageObserved": True,
            "stopped": True,
        }

    def _wait_for_accepted_relationship(
        self,
        session: Any,
        *,
        request_id: str,
        sender_ptid: str,
        receiver_ptid: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            projection = self._mapping(
                session.call_action("social.reconcile"),
                "accepted relationship projection",
            )
            requests = projection.get("friendRequests")
            if not isinstance(requests, list):
                return None
            return next(
                (
                    dict(item)
                    for item in requests
                    if isinstance(item, Mapping)
                    and item.get("requestId") == request_id
                    and item.get("senderPtid") == sender_ptid
                    and item.get("receiverPtid") == receiver_ptid
                    and item.get("status") == 2
                ),
                None,
            )

        return self._wait_for_value(
            read,
            "accepted recovery relationship",
        )

    def _run_recovery_ui_journey(
        self,
        *,
        session: Any,
        journey_id: str,
    ) -> dict[str, Any]:
        draft = session.call_action(
            "reliability.draft.write",
            {
                "kind": "chat",
                "targetId": f"recovery-ui-{journey_id}",
                "text": f"recovery-ui-{journey_id}-draft",
            },
        )
        restart = session.call_action("lifecycle.restart")
        if restart != {"requested": True, "scope": "webview"}:
            raise GateError("recovery UI restart was not acknowledged")
        snapshot = self._wait_for_recovery_kind(
            session,
            "draft-restore-pending",
        )
        require_retained_drafts(
            self._reliability_snapshot(
                session.call_action("reliability.snapshot"),
                "recovery UI reliability snapshot",
            ),
            (draft,),
        )
        return {
            "scenario": "recovery-ui",
            "visibleState": "draft-restore-pending",
            "actions": ["restore", "discard"],
            "snapshot": snapshot,
        }

    def _run_moment_draft_image_preview(self, session: Any, journey_id: str) -> dict[str, Any]:
        if session.platform != "ios":
            raise GateError("Moment photo selection requires the owned iOS Simulator")
        seed = REPO_ROOT / "apps/mobile/src-tauri/icons/icon.png"
        seeded = subprocess.run(
            ["xcrun", "simctl", "addmedia", session.device.identifier, str(seed)],
            capture_output=True, text=True, timeout=30, check=False,
        )
        if seeded.returncode != 0:
            raise GateError("Could not seed the owned Moments Simulator photo library")

        composer = '[data-acceptance-id="social-composer"]'
        editor = f'{composer} [data-acceptance-id="social-composer-text"]'
        ready = f'{composer} [data-product-surface="moments.composer-media-ready"] img'
        remove = f'{composer} [data-action-id="compose.image.remove.0"]'
        marker = f"moment-image-draft-{journey_id}"
        open_mobile_moments_feed(self, session)

        def reopen() -> None:
            self._click_ui(
                session, '[data-acceptance-id="social-composer-open"]', "Open Moment composer",
            )

        def decoded(label: str) -> dict[str, Any]:
            return self._wait_for_value(
                lambda: session.execute_script(
                    """
const image = document.querySelector(arguments[0]);
return image?.complete && image.naturalWidth > 0 && image.naturalHeight > 0
  && image.getClientRects().length > 0 && !image.closest('[hidden], [inert]')
  ? {width: image.naturalWidth, height: image.naturalHeight} : null;
""",
                    ready,
                ),
                label,
            )

        def close() -> None:
            point = self._wait_for_value(
                lambda: session.execute_script(
                    """
const surface = document.querySelector(arguments[0]);
const backdrop = surface?.parentElement;
const rect = backdrop?.getBoundingClientRect();
if (!rect || !surface) return null;
const x = rect.left + rect.width / 2;
const y = (rect.top + surface.getBoundingClientRect().top) / 2;
return document.elementFromPoint(x, y) === backdrop ? {x, y} : null;
""",
                    composer,
                ),
                "Visible Moment backdrop outside the composer",
            )
            session.switch_to_native()
            try:
                session.execute_script("mobile: tap", point)
            finally:
                session.switch_to_app_webview()
            self._wait_ui_absent(session, composer, "Close persisted Moment composer")

        reopen()
        self._set_ui_value(session, editor, marker, "Marker for the Moment image draft")
        self._click_ui(
            session, '[data-acceptance-id="social-composer-media-add"]', "Open native Moment photo picker",
        )
        session.switch_to_native()
        selection = self._select_native_photo(session, confirm_selection=True)
        session.switch_to_app_webview()
        selected = decoded("Selected Moment image decodes in the composer")
        close()
        reopen()
        restored = decoded("Reopened Moment draft reacquires and decodes its image")
        if restored != selected:
            raise GateError("Restored Moment image dimensions differ from the selected photo")
        self._click_ui(session, remove, "Remove the restored Moment image")
        self._wait_ui_absent(session, remove, "Removed Moment image leaves the album")
        close()
        reopen()
        self._wait_for_value(
            lambda: session.execute_script(
                "return document.querySelector(arguments[0])?.value === arguments[1] || null;",
                editor, marker,
            ),
            "The same draft is restored before checking that the image was removed",
        )
        self._wait_ui_absent(session, remove, "Removed Moment image is absent from the reopened draft")
        self._click_ui(session, f'{composer} [data-acceptance-id="social-composer-clear"]', "Clear the test draft")
        close()
        return {"nativeSelection": selection, "selected": selected, "restored": restored, "removed": True}

    def _run_moments_journey(
        self,
        *,
        sender_session: Any,
        receiver_session: Any,
        sender: MessagingActor,
        receiver: MessagingActor,
        journey: MobileMessagingJourney,
        journey_id: str,
    ) -> dict[str, Any]:
        text = f"mobile-moment-{journey_id}"
        for session in (sender_session, receiver_session):
            self._prepare_private_keys(session)
        published = self._mapping(
            sender_session.call_action(
                "moments.publish",
                {"text": text, "audienceKind": 6,
                 "audience": {"kind": "CUSTOM_ALLOW", "actorPtids": [receiver.ptid]}},
            ),
            "published Moment",
        )
        post_id = self._text(published.get("postId"), "published Moment ID")
        if (
            published.get("authorPtid") != sender.ptid
            or published.get("text") != text
        ):
            raise GateError("published Moment identity or content changed")

        receiver_post = self._wait_for_moment(
            receiver_session,
            post_id,
            text,
        )
        reactions = receiver_session.call_action(
            "moments.react",
            {"postId": post_id, "reactionKind": 1, "active": True},
        )
        if not self._reaction_active(reactions, 1):
            raise GateError("Moment reaction readback is incomplete")
        comment = self._mapping(
            receiver_session.call_action(
                "moments.comment",
                {
                    "postId": post_id,
                    "content": f"comment-{journey_id}",
                },
            ),
            "Moment comment",
        )
        comment_id = self._text(
            comment.get("commentId"),
            "Moment comment ID",
        )
        # A granted viewer can comment to the post author before becoming
        # friends. The author's reply requires the accepted relationship.
        journey.ensure_accepted_relationship(
            sender_session,
            receiver_session,
            sender=sender,
            receiver=receiver,
            federation_id=sender.federation_id,
        )
        reply = self._mapping(
            sender_session.call_action(
                "moments.comment",
                {
                    "postId": post_id,
                    "content": f"reply-{journey_id}",
                    "replyToCommentId": comment_id,
                },
            ),
            "Moment reply",
        )
        reply_id = self._text(reply.get("commentId"), "Moment reply ID")
        comments = self._wait_for_comments(
            receiver_session,
            post_id,
            {comment_id, reply_id},
        )
        mention_ids: set[str] = set()
        # Notifications paginate across posts. Keep each real thread below the
        # private Comment limit of 30 per actor and post in the current window.
        for batch, indices in enumerate((range(16), range(16, 31)), start=1):
            private_post = journey.call_write_action(
                sender_session, sender.client_id, "moments.private.publishText",
                {
                    "draftId": f"notification-{journey_id}-{batch}", "draftRevision": 1,
                    "text": f"Notification journey {journey_id} ({batch})",
                    "audience": {"kind": "CUSTOM_ALLOW", "actorPtids": [receiver.ptid]},
                },
                "Mention notification parent Moment",
            )
            if private_post.get("state") != "PUBLISHED":
                raise GateError("Mention notification parent Moment was not published")
            private_post_id = self._text(private_post.get("postId"), "Mention notification parent ID")
            self._wait_for_value(
                lambda: True if self._mapping(
                    receiver_session.call_action("moments.private.readText", {"postId": private_post_id}),
                    "Mention parent receiver readback",
                ).get("state") == "CONTENT_READY" else None,
                "Receiver can read the notification parent",
            )
            for index in indices:
                mention = journey.call_write_action(
                    receiver_session, receiver.client_id, "moments.private.comment.submit",
                    {
                        "draftId": f"mention-{journey_id}-{index}", "draftRevision": 1,
                        "postId": private_post_id, "text": f"@Alice notification {journey_id}-{index}",
                        "mentions": [{"actorPtid": sender.ptid, "offset": 0, "length": 6, "display": "Alice"}],
                    },
                    "Committed comment mention",
                )
                if mention.get("state") != "COMMENT_POSTED" or mention.get("mentionCount") != 1:
                    raise GateError("Comment mention was not committed by its real owner")
                mention_id = self._text(mention.get("commentId"), "Mention comment ID")
                mention_ids.add(mention_id)
        if len(mention_ids) != 31:
            raise GateError("Notification page fixture must contain distinct real comments")
        notification_ui = self._run_notification_ui(
            sender_session, comment_id=mention_id, post_id=private_post_id,
            expected_comment_ids=mention_ids,
        )
        unreacted = receiver_session.call_action(
            "moments.react",
            {"postId": post_id, "reactionKind": 1, "active": False},
        )
        if self._reaction_active(unreacted, 1):
            raise GateError("Moment reaction rollback did not converge")

        draft = sender_session.call_action(
            "reliability.draft.write",
            {
                "kind": "moment",
                "targetId": f"moment-compose-{journey_id}",
                "text": f"moment-draft-{journey_id}",
                "audienceKind": 1,
            },
        )
        sender_session.call_action("lifecycle.restart")
        require_retained_drafts(
            {
                "drafts": sender_session.call_action(
                    "reliability.draft.read",
                    {"kind": "moment"},
                )
            },
            (draft,),
        )
        sender_session.call_action(
            "reliability.draft.action",
            {"kind": "moment", "action": "discard"},
        )
        return {
            "scenario": "moments",
            "audience": "CUSTOM_ALLOW",
            "post": receiver_post,
            "reactionCommitted": True,
            "reactionRolledBack": True,
            "commentId": comment_id,
            "replyId": reply_id,
            "commentCount": len(comments),
            "notificationUi": notification_ui,
            "draftRestartReadback": True,
            "senderPtid": sender.ptid,
            "receiverPtid": receiver.ptid,
        }

    def _wait_for_friend_request(
        self,
        session: Any,
        *,
        request_id: str,
        sender_ptid: str,
        receiver_ptid: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            projection = self._mapping(
                session.call_action("social.reconcile"),
                "receiver Social projection",
            )
            requests = projection.get("friendRequests")
            if not isinstance(requests, list):
                return None
            return next(
                (
                    dict(item)
                    for item in requests
                    if isinstance(item, Mapping)
                    and item.get("requestId") == request_id
                    and item.get("senderPtid") == sender_ptid
                    and item.get("receiverPtid") == receiver_ptid
                ),
                None,
            )

        return self._wait_for_value(read, "receiver Friend Request")

    def _wait_for_moment(
        self,
        session: Any,
        post_id: str,
        text: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            value = read_mobile_moments_feed(session)
            if value is None:
                return None
            feed = self._mapping(
                value,
                "receiver Moments feed",
            )
            posts = feed.get("posts")
            if not isinstance(posts, list):
                return None
            return next(
                (
                    dict(item)
                    for item in posts
                    if isinstance(item, Mapping)
                    and item.get("postId") == post_id
                    and item.get("text") == text
                ),
                None,
            )

        return self._wait_for_value(read, "receiver Moment")

    def _wait_for_comments(
        self,
        session: Any,
        post_id: str,
        expected_ids: set[str],
    ) -> list[dict[str, Any]]:
        def read() -> list[dict[str, Any]] | None:
            raw = session.call_action(
                "moments.comments.read",
                {"postId": post_id},
            )
            if not isinstance(raw, list):
                return None
            comments = [
                dict(item) for item in raw if isinstance(item, Mapping)
            ]
            actual = {
                str(item.get("commentId", "")) for item in comments
            }
            return comments if expected_ids.issubset(actual) else None

        return self._wait_for_value(read, "Moment comments")

    def _wait_for_recovery_kind(
        self,
        session: Any,
        kind: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            snapshot = self._mapping(
                session.call_action("recovery.snapshot"),
                "recovery projection",
            )
            states = snapshot.get("states")
            if not isinstance(states, list):
                return None
            return snapshot if any(
                isinstance(item, Mapping) and item.get("kind") == kind
                for item in states
            ) else None

        return self._wait_for_value(read, f"recovery state {kind}")

    @staticmethod
    def _wait_for_value(
        read: Any,
        label: str,
        timeout_seconds: float = 30.0,
    ) -> Any:
        deadline = time.monotonic() + timeout_seconds
        while time.monotonic() < deadline:
            value = read()
            if value is not None:
                return value
            time.sleep(0.25)
        raise GateError(f"{label} did not converge")

    @staticmethod
    def _reliability_snapshot(
        value: Any,
        label: str,
    ) -> dict[str, Any]:
        snapshot = SimulatorSocialGate._mapping(value, label)
        if (
            not isinstance(snapshot.get("runtime"), Mapping)
            or not isinstance(snapshot.get("commands"), list)
            or not isinstance(snapshot.get("drafts"), list)
            or not isinstance(snapshot.get("checkpoints"), list)
        ):
            raise GateError(f"{label} is incomplete")
        return snapshot

    def _wait_for_reliability_snapshot(
        self,
        session: Any,
        label: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            try:
                value = session.call_action("reliability.snapshot")
            except DriverError as error:
                if "reliabilityScopeUnavailable" in str(error):
                    return None
                raise
            return self._reliability_snapshot(value, label)

        return self._wait_for_value(read, label)

    def _wait_for_write_admission(
        self,
        session: Any,
        label: str,
    ) -> dict[str, Any]:
        def read() -> dict[str, Any] | None:
            snapshot = self._mapping(
                session.call_action("recovery.snapshot"),
                label,
            )
            admission = snapshot.get("writeAdmission")
            return (
                dict(admission)
                if isinstance(admission, Mapping)
                and admission.get("open") is True
                and admission.get("reason") is None
                else None
            )

        return self._wait_for_value(read, label)

    def _require_runtime_graph_ready(
        self,
        session: Any,
        label: str,
    ) -> dict[str, Any]:
        readiness = self._mapping(
            session.call_action(
                "lifecycle.waitReady",
                {"includeDiagnostics": True},
            ),
            f"{label} lifecycle readiness",
        )
        runtimes = readiness.get("runtimes")
        if readiness.get("phase") != "ACTIVE" or not isinstance(
            runtimes,
            list,
        ):
            raise GateError(f"{label} runtime graph did not become active")
        raw_runtime_errors = readiness.get("runtimeErrors")
        runtime_errors = {
            str(error["runtimeId"]): redact_text(
                str(error.get("error") or "")
            )[-500:]
            for error in raw_runtime_errors
            if isinstance(error, Mapping)
            and isinstance(error.get("runtimeId"), str)
        } if isinstance(raw_runtime_errors, list) else {}
        failed = sorted(
            (
                str(runtime["id"]),
                str(runtime.get("errorKey") or ""),
                runtime_errors.get(str(runtime["id"]), ""),
            )
            for runtime in runtimes
            if isinstance(runtime, Mapping)
            and runtime.get("status") != "ready"
            and isinstance(runtime.get("id"), str)
        )
        if failed:
            details = ",".join(
                runtime_id
                + (f"[{error_key}]" if error_key else "")
                + (f":{error}" if error else "")
                for runtime_id, error_key, error in failed
            )
            raise GateError(
                f"{label} runtime graph failed: {details}"
            )
        return {
            "generation": readiness.get("generation"),
            "phase": readiness.get("phase"),
            "readyRuntimeIds": sorted(
                str(runtime["id"])
                for runtime in runtimes
                if isinstance(runtime, Mapping)
                and runtime.get("status") == "ready"
                and isinstance(runtime.get("id"), str)
            ),
        }

    def _wait_for_enrolled_device(
        self,
        session: Any,
        actor: MessagingActor,
        label: str,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + 30.0
        last = {
            "active": False,
            "actorMatch": False,
            "devicePresent": False,
        }
        while time.monotonic() < deadline:
            try:
                value = self._mapping(
                    session.call_action("getRealtimeDevice"),
                    label,
                )
            except DriverError as error:
                if "getRealtimeDevice" in str(error):
                    time.sleep(0.25)
                    continue
                raise
            last = {
                "active": value.get("active") is True,
                "actorMatch": value.get("actorPtid") == actor.ptid,
                "devicePresent": (
                    isinstance(value.get("deviceId"), str)
                    and bool(value["deviceId"].strip())
                ),
            }
            if all(last.values()):
                return value
            time.sleep(0.25)
        recovery_states: list[str] = []
        try:
            recovery = self._mapping(
                session.call_action("recovery.snapshot"),
                f"{label} recovery projection",
            )
            states = recovery.get("states")
            if isinstance(states, list):
                for item in states:
                    if not isinstance(item, Mapping) or not isinstance(
                        item.get("kind"),
                        str,
                    ):
                        continue
                    kind = str(item["kind"])
                    detail = item.get("detail")
                    runtime_ids = (
                        detail.get("runtimeIds")
                        if isinstance(detail, Mapping)
                        else None
                    )
                    if isinstance(runtime_ids, list):
                        safe_runtime_ids = sorted(
                            str(runtime_id)
                            for runtime_id in runtime_ids
                            if isinstance(runtime_id, str)
                            and runtime_id.strip()
                        )
                        if safe_runtime_ids:
                            kind += f"({','.join(safe_runtime_ids)})"
                    recovery_states.append(kind)
                recovery_states.sort()
        except (DriverError, GateError):
            pass
        raise GateError(
            f"{label} did not converge: "
            f"active={last['active']}, "
            f"actorMatch={last['actorMatch']}, "
            f"devicePresent={last['devicePresent']}, "
            f"recoveryStates={','.join(recovery_states) or '<none>'}"
        )

    @staticmethod
    def _require_command(
        snapshot: Mapping[str, Any],
        command_id: str,
        payload_sha256: str,
        allowed_states: set[str],
    ) -> None:
        commands = snapshot.get("commands")
        if not isinstance(commands, list):
            raise GateError("recovery command projection is unavailable")
        matching_id = [
            item
            for item in commands
            if isinstance(item, Mapping)
            and item.get("commandId") == command_id
        ]
        if not matching_id:
            raise GateError("recovery command is missing from durable snapshot")
        matching_payload = [
            item
            for item in matching_id
            if item.get("payloadSha256") == payload_sha256
        ]
        if not matching_payload:
            raise GateError("recovery command payload identity changed")
        observed_states = sorted({
            str(item.get("state"))
            for item in matching_payload
            if isinstance(item.get("state"), str)
        })
        if not any(
            item.get("state") in allowed_states
            for item in matching_payload
        ):
            raise GateError(
                "recovery command state left the expected recovery set: "
                + ",".join(observed_states or ["<missing>"])
            )

    @staticmethod
    def _reaction_active(
        value: Any,
        reaction_kind: int,
    ) -> bool:
        if not isinstance(value, list):
            return False
        matched = next(
            (
                item
                for item in value
                if isinstance(item, Mapping)
                and item.get("kind") == reaction_kind
            ),
            None,
        )
        return bool(
            matched
            and matched.get("reactedByViewer") is True
            and int(str(matched.get("count", "0"))) >= 1
        )

    @staticmethod
    def _mapping(value: Any, label: str) -> dict[str, Any]:
        if not isinstance(value, Mapping):
            raise GateError(f"{label} must be an object")
        return dict(value)

    @staticmethod
    def _text(value: Any, label: str) -> str:
        if not isinstance(value, str) or not value.strip():
            raise GateError(f"{label} must be non-empty")
        return value

    @staticmethod
    def _sha256(value: Any, label: str) -> str:
        if (
            not isinstance(value, str)
            or len(value) != 64
            or any(character not in "0123456789abcdef" for character in value)
        ):
            raise GateError(f"{label} must be lowercase SHA-256")
        return value

    def _capture_client(
        self,
        artifacts: ArtifactSession,
        session: Any,
        client_id: str,
    ) -> dict[str, Any]:
        if self._parent_runtime is not None:
            self._parent_runtime.require_recovery_export(session.client_id)
        session.switch_to_native()
        screenshot = artifacts.write_bytes(
            f"mobile-simulator-social/{self.scenario}/{client_id}/screenshot.png",
            session.screenshot_bytes(),
            media_type="image/png",
            role=f"mobile-simulator-social-screenshot/{client_id}",
        )
        session.switch_to_app_webview()
        markup = _redacted_markup(session.get_page_source())
        dom = artifacts.write_bytes(
            f"mobile-simulator-social/{self.scenario}/{client_id}/web-dom.html",
            markup,
            media_type="text/html",
            role=f"mobile-simulator-social-dom/{client_id}",
        )
        if (
            b'data-testid="chat-render-error"' in markup
            or b"Chat could not be displayed." in markup
        ):
            raise GateError(
                f"{client_id} rendered the Mobile Chat error boundary"
            )
        return {
            "clientId": client_id,
            "screenshot": screenshot.to_dict(),
            "dom": dom.to_dict(),
        }

    @staticmethod
    def _required_object(
        owner: Mapping[str, Any],
        name: str,
        resource: str,
    ) -> dict[str, Any]:
        value = owner.get(name)
        if not isinstance(value, dict):
            raise SimulatorGateBlocked(
                f"{resource} requires object {name}",
                f"{ENVIRONMENT_ID}:{name}",
            )
        return value

    @staticmethod
    def _required_text(
        owner: Mapping[str, Any],
        name: str,
        resource: str,
    ) -> str:
        value = owner.get(name)
        if not isinstance(value, str) or not value.strip():
            raise SimulatorGateBlocked(
                f"{resource} requires {name}",
                f"{ENVIRONMENT_ID}:{name}",
            )
        return value.strip()

    def _result_base(self, status: str) -> dict[str, Any]:
        metadata = self.scenario_metadata[self.scenario]
        return {
            "artifactKind": "acceptance-gate-evidence-report",
            "gateId": self.gate_id,
            "gate": self.gate_id,
            "environment": self.environment_id,
            "runtimeCell": self.gate_id,
            "scenario": self.scenario,
            "status": status,
            "completionStatus": (
                "DONE"
                if status == "PASS"
                else "BLOCKED"
                if status == "BLOCKED"
                else "PARTIAL"
            ),
            "proofStatus": "PROVEN" if status == "PASS" else "UNPROVEN",
            "phase": metadata["phase"],
            "bom": list(metadata["bom"]),
            "spec": list(metadata["spec"]),
            "observedScope": [
                "two isolated simulator clients",
                "two actors bound to one source-attested Station",
                "production Mobile Harness actions",
            ],
            "unprovenScope": list(OPTIONAL_DIAGNOSTIC_SCOPE),
            "physicalDeviceClaimed": False,
            "stationMocksUsed": False,
        }

    @staticmethod
    def _assertions_from_social_evidence(
        *,
        report_base: Mapping[str, Any],
        source_identity: Mapping[str, Any],
        runtime_identity: Mapping[str, Any],
        authentication: Mapping[str, Mapping[str, Any]],
        actor_identity_preparation: Mapping[str, Mapping[str, Any]],
        captures: Mapping[str, Mapping[str, Any]],
        journey_result: Mapping[str, Any],
    ) -> list[dict[str, Any]]:
        """Build explicit, evidence-derived assertions for the proof contract.

        Every predicate restates an observation already enforced while the
        journey ran (source/runtime identity validation, production
        authentication, fresh actor preparation, error-boundary-free
        captures). Core proof never accepts the PASS label on its own, so a
        missing or failed observation is surfaced as a ``passed: False``
        assertion and the caller fails closed before sealing the report.
        """
        scenario = report_base["scenario"]
        source_commit = source_identity.get("commit")
        source_digest = source_identity.get("workspaceDigest")
        assertions: list[dict[str, Any]] = [
            {
                "name": f"{scenario}:source-commit-and-workspace-digest-bound",
                "passed": (
                    isinstance(source_commit, str)
                    and source_commit not in {"", "unknown"}
                    and isinstance(source_digest, str)
                    and source_digest not in {"", "unknown"}
                ),
            },
            {
                "name": f"{scenario}:runtime-identity-verified",
                "passed": isinstance(runtime_identity, Mapping)
                and bool(runtime_identity),
            },
            {
                "name": f"{scenario}:journey-produced-structured-evidence",
                "passed": isinstance(journey_result, Mapping)
                and bool(journey_result),
            },
            {
                "name": f"{scenario}:production-actions-without-station-mocks",
                "passed": report_base.get("stationMocksUsed") is False,
            },
            {
                "name": f"{scenario}:simulator-does-not-claim-physical-device",
                "passed": report_base.get("physicalDeviceClaimed") is False,
            },
        ]
        for client_id in sorted(set(captures) | set(authentication)):
            capture = captures.get(client_id)
            screenshot = (
                capture.get("screenshot")
                if isinstance(capture, Mapping)
                else None
            )
            dom = capture.get("dom") if isinstance(capture, Mapping) else None
            assertions.extend([
                {
                    "name": (
                        f"{scenario}:{client_id}:"
                        "production-authentication-observed"
                    ),
                    "passed": isinstance(
                        authentication.get(client_id), Mapping
                    )
                    and bool(authentication.get(client_id)),
                },
                {
                    "name": (
                        f"{scenario}:{client_id}:"
                        "retained-actor-identity-prepared"
                    ),
                    "passed": isinstance(
                        actor_identity_preparation.get(client_id), Mapping
                    )
                    and bool(actor_identity_preparation.get(client_id)),
                },
                {
                    "name": (
                        f"{scenario}:{client_id}:"
                        "dom-and-screenshot-captured-without-error-boundary"
                    ),
                    "passed": isinstance(screenshot, Mapping)
                    and isinstance(dom, Mapping)
                    and bool(screenshot.get("path"))
                    and bool(dom.get("path")),
                },
            ])
        if scenario == "social-convergence":
            assertions.append(
                {
                    "name": f"{scenario}:local-direct-scope-proven",
                    "passed": journey_result.get("directScope") == "local",
                }
            )
        if scenario == "moments":
            images = journey_result.get("nativeComposerImages", {})
            selected = images.get("selected", {})
            assertions.append({
                "name": "moments:native-image-decodes-restores-and-removes",
                "passed": (
                    images.get("nativeSelection", {}).get("selectionConfirmed") is True
                    and selected.get("width", 0) > 0
                    and selected.get("height", 0) > 0
                    and images.get("restored") == selected
                    and images.get("removed") is True
                ),
            })
        if scenario == "recovery":
            try:
                require_archive_tail(journey_result.get("archiveRecovery"))
                archive_passed = True
            except (GateError, KeyError, TypeError):
                archive_passed = False
            assertions.extend({
                "name": f"recovery:archive:{name}", "passed": archive_passed,
            } for name in ARCHIVE_ASSERTION_NAMES)
        if scenario == "ios-social-parity":
            from .social_scroll_boundary import require_boundary

            thread = next((item for item in journey_result.get("scenarios", [])
                if item.get("scenarioId") == "rc01-thread-reaction"), {})
            boundaries = thread.get("longCommentBoundaries", {})
            for client_id in ("sim-ios", "sim-ios-peer"):
                observation = boundaries.get(client_id, {})
                try:
                    require_boundary(observation["before"], observation["after"])
                    passed = all(
                        observation.get("captures", {}).get(stage, {})
                        .get("screenshot", {}).get("path")
                        for stage in ("top", "scrolled")
                    )
                except (GateError, KeyError, TypeError):
                    passed = False
                assertions.append({
                    "name": f"{scenario}:{client_id}:native-long-comments-clipped-below-fixed-toolbar",
                    "passed": bool(passed),
                })
        if scenario in {"chat", "chat-contacts"}:
            native_text = journey_result.get("nativeText", {})
            for kind in ("direct", "group"):
                directions = native_text.get(kind, {}) if isinstance(native_text, Mapping) else {}
                for direction in ("forward", "reverse"):
                    text = directions.get(direction, {}) if isinstance(directions, Mapping) else {}
                    try:
                        typing = observation_snapshot(text.get("typingObservation"))
                        typing_passed = (
                            text.get("typingCleared") is True
                            and typing["state"] == "cleared"
                            and typing["visible"] is False
                            and typing["matchedAtMs"] is not None
                            and typing["clearedAtMs"] is not None
                            and typing["samples"] > 0
                        )
                    except DriverError:
                        typing_passed = False
                    assertions.append({
                        "name": f"{scenario}:{kind}:{direction}:fresh-visible-typing-start-and-clear",
                        "passed": typing_passed,
                    })
                    assertions.append({
                        "name": f"{scenario}:{kind}:{direction}:visible-text-receipt-and-draft",
                        "passed": (
                            text.get("harnessSendUsed") is False
                            and bool(text.get("messageId"))
                            and text.get("senderUi", {}).get("messageVisible") is True
                            and text.get("senderUi", {}).get("draftVisible") is True
                            and text.get("receiverUi", {}).get("messageVisible") is True
                            and text.get("receiverUi", {}).get("draftVisible") is True
                            and text.get("senderReceipt") in {"delivered", "read"}
                            and bool(text.get("receiverCapture", {}).get("dom", {}).get("path"))
                            and bool(text.get("receiverCapture", {}).get("screenshot", {}).get("path"))
                        ),
                    })
        if scenario == "chat":
            composer_ux = journey_result.get("composerUx", {})
            for kind in ("direct", "group"):
                for client_id in ("sim-ios", "sim-ios-peer"):
                    states = composer_ux.get(f"{kind}:{client_id}", {})
                    assertions.append({
                        "name": f"chat:{kind}:{client_id}:native-composer-keyboard-panels-and-sheet",
                        "passed": (
                            isinstance(states, Mapping)
                            and set(states) == {"default", "keyboard", "emoji", "tools", "sheet"}
                            and all(bool(state.get("screenshot", {}).get("path")) for state in states.values())
                            and isinstance(states.get("keyboard", {}).get("keyboardAudit"), Mapping)
                            and states.get("emoji", {}).get("keyboardDismissal", {}).get("visibleKeyboardCount") == 0
                            and bool(states.get("emoji", {}).get("keyboardDismissal", {}).get("accessibility", {}).get("path"))
                        ),
                    })
            native_media = journey_result.get("nativeMedia", {})
            for kind in ("direct", "group"):
                directions = native_media.get(kind, {}) if isinstance(native_media, Mapping) else {}
                for direction in ("forward", "reverse"):
                    media = directions.get(direction, {}) if isinstance(directions, Mapping) else {}
                    image = media.get("image", {}) if isinstance(media, Mapping) else {}
                    voice = media.get("voice", {}) if isinstance(media, Mapping) else {}
                    assertions.extend([
                        {
                            "name": f"chat:{kind}:{direction}:native-photo-cancel-selection-and-receiver-decode",
                            "passed": (
                                image.get("fixturePickerResultInjected") is False
                                and image.get("cancelled", {}).get("draftPreserved") is True
                                and image.get("cancelled", {}).get("attachmentCount") == 0
                                and image.get("cancelled", {}).get("editableFocus") is False
                                and image.get("receiverDecoded", {}).get("decoded") is True
                                and bool(image.get("nativeAccessibility", {}).get("path"))
                                and bool(image.get("nativeScreenshot", {}).get("path"))
                            ),
                        },
                        {
                            "name": f"chat:{kind}:{direction}:real-microphone-and-receiver-playback",
                            "passed": (
                                voice.get("syntheticAudioInjected") is False
                                and voice.get("receiverBytesOpened") is True
                                and voice.get("receiverDecoded", {}).get("decoded") is True
                                and voice.get("receiverPlayback", {}).get("played") is True
                            ),
                        },
                    ])
        return assertions
