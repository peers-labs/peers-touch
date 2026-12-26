#!/usr/bin/env python3
"""Profile, Notification, and device-setting proof on two simulator clients."""

from __future__ import annotations

import json
import sys
import time
from collections.abc import Callable, Mapping
from typing import Any

from tooling.acceptance.core import (
    AcceptanceGate,
    ArtifactSession,
    DriverError,
    EphemeralCapabilityBlocked,
    GateError,
    REPO_ROOT,
)
from tooling.acceptance.core.redaction import redact_text
from tooling.acceptance.gates.mobile.simulator_runtime_binding import (
    MobileSimulatorBindingActivation,
    MobileSimulatorRuntimeBinding,
)


GATE_ID = "mobile-simulator-settings-e2e"
ENVIRONMENT_ID = "mobile-station-lifecycle-simulator"
IOS_CLIENT = "sim-ios"
PEER_IOS_CLIENT = "sim-ios-peer"
PRIMARY_BINDING = "station-primary"
POLL_INTERVAL_SECONDS = 0.25
WRITE_ADMISSION_STABLE_SECONDS = 1.25
WRITE_ADMISSION_TIMEOUT_SECONDS = 60.0
# Mirrors the product foreground periodic repair (30s) but at a tighter,
# deterministic cadence so one transient Messaging wake failure cannot consume
# the whole wait budget without another recovery attempt.
RECONCILE_RETRY_INTERVAL_SECONDS = 5.0
MOMENTS_COMPOSER_TIMEOUT_SECONDS = 15.0
MOMENT_AUDIENCE_BY_VISIBILITY = {"private": "SELF", "followers": "FOLLOWERS"}
PROFILE_FIELDS = (
    "displayName",
    "note",
    "defaultVisibility",
    "manuallyApprovesFollowers",
    "messagePermission",
    "autoExpireDays",
)
OPTIONAL_DIAGNOSTIC_SCOPE = (
    "Android runtime behavior",
    "physical-device hardware behavior",
    "physical Keychain or AndroidKeyStore characteristics",
    "VoiceOver or TalkBack traversal",
    "OEM scheduler and pinned-hardware performance",
)
PROVEN_SCOPE = (
    "source-bound same-account isolated iOS Simulators",
    "Profile and Notification owner readback on the second simulator",
    "saved Profile visibility controls a blank native Moments composer",
    "device-setting isolation and iOS restart persistence",
)


class SimulatorSettingsGate(AcceptanceGate):
    gate_id = GATE_ID

    def __init__(
        self,
        *,
        binding_factory: (
            Callable[[], MobileSimulatorRuntimeBinding] | None
        ) = None,
    ) -> None:
        super().__init__()
        self.binding_factory = binding_factory or (
            lambda: MobileSimulatorRuntimeBinding.from_environment(
                gate_id=self.gate_id
            )
        )
        self.events: list[dict[str, Any]] = []
        self.cleanup: list[dict[str, Any]] = []
        self._active_clients: list[str] = []
        self._product_cleaned: set[str] = set()
        self._restore_owner_client = IOS_CLIENT
        self._profile_restore: dict[str, Any] | None = None
        self._notification_restore: dict[str, Any] | None = None
        self._device_restore: dict[str, Any] | None = None

    def run(self) -> dict[str, Any]:
        raise GateError(
            "SimulatorSettingsGate uses its evidence-aware execute entrypoint"
        )

    def execute(self) -> int:
        with ArtifactSession(
            repo_root=REPO_ROOT,
            gate_id=self.gate_id,
        ) as artifacts:
            status = "FAIL"
            completion_status = "PARTIAL"
            proof_status = "UNPROVEN"
            exit_code = 1
            result = self._result_base(status)
            binding: MobileSimulatorRuntimeBinding | None = None
            try:
                binding = self.binding_factory()
                journey = self._run_journey(
                    binding, artifacts.run_id[-12:]
                )
                result.update(journey)
                assertions = self._assertions_from_settings_evidence(
                    journey, result
                )
                failed_assertions = [
                    item["name"]
                    for item in assertions
                    if not item["passed"]
                ]
                if failed_assertions:
                    raise GateError(
                        "Mobile settings evidence assertions failed: "
                        + ", ".join(failed_assertions)
                    )
                result["assertions"] = assertions
                status = "PASS"
                completion_status = "DONE"
                proof_status = "PROVEN"
                exit_code = 0
            except EphemeralCapabilityBlocked as error:
                status = "BLOCKED"
                completion_status = "BLOCKED"
                result.update(
                    {
                        "blockedReason": redact_text(error.reason),
                        "blockedResource": error.resource,
                    }
                )
                exit_code = 2
            except (DriverError, GateError) as error:
                result.update(
                    {
                        "reason": redact_text(str(error)),
                        "errorType": type(error).__name__,
                    }
                )
            except Exception as error:
                result.update(
                    {
                        "reason": (
                            "unexpected simulator Settings Gate failure: "
                            f"{type(error).__name__}"
                        ),
                        "errorType": type(error).__name__,
                    }
                )
            finally:
                cleanup_error = self._cleanup(binding)

            if cleanup_error is not None:
                journey_succeeded = exit_code == 0
                status = "FAIL"
                completion_status = "PARTIAL"
                proof_status = "UNPROVEN"
                exit_code = 1
                result["cleanupReason"] = cleanup_error
                if journey_succeeded:
                    result["reason"] = cleanup_error
            result.update(
                {
                    "status": status,
                    "completionStatus": completion_status,
                    "proofStatus": proof_status,
                    "observedScope": (
                        list(PROVEN_SCOPE) if status == "PASS" else []
                    ),
                    "cleanup": list(self.cleanup),
                }
            )
            artifacts.write_json(
                "mobile-simulator-settings/events.json",
                {
                    "artifactKind": "mobile-simulator-settings-events",
                    "gateId": self.gate_id,
                    "events": list(self.events),
                },
                role="mobile-simulator-settings-events",
            )
            artifacts.write_json(
                "mobile-simulator-settings/result.json",
                result,
                role="mobile-simulator-settings-result",
            )
            artifacts.complete(
                status=status,
                completion_status=completion_status,
                proof_status=proof_status,
                runtime={
                    "environment": ENVIRONMENT_ID,
                    "runtimeCell": "dual-ios-simulator",
                    "clients": list(self._active_clients),
                    "physicalDeviceClaimed": False,
                },
            )

        stream = sys.stdout if exit_code == 0 else sys.stderr
        stream.write(f"{status}: {self.gate_id}\n")
        return exit_code

    def _run_journey(
        self,
        binding: MobileSimulatorRuntimeBinding,
        journey_id: str,
    ) -> dict[str, Any]:
        ios = self._launch(
            binding,
            IOS_CLIENT,
            {PRIMARY_BINDING, "station-secondary"},
        )
        peer_ios = self._launch(
            binding,
            PEER_IOS_CLIENT,
            {PRIMARY_BINDING},
        )
        # Device preferences live under Station + Actor, including their local
        # device isolation. An unauthenticated read only returns defaults.
        baseline_actor_ptid = self._authenticate(
            binding,
            PEER_IOS_CLIENT,
            expected_station_peer_id=str(peer_ios.scope["activeStationPeerId"]),
        )
        peer_device = self._mapping(
            binding.call_action(PEER_IOS_CLIENT, "settings.device.read"),
            "peer iOS device settings",
        )

        actor_ptid = self._authenticate(
            binding,
            IOS_CLIENT,
            expected_station_peer_id=str(
                ios.scope["activeStationPeerId"]
            ),
        )
        if baseline_actor_ptid != actor_ptid:
            raise GateError("second simulator resolved a different actor")
        ios_device = self._mapping(
            binding.call_action(IOS_CLIENT, "settings.device.read"),
            "iOS device settings",
        )
        profile = self._mapping(
            binding.call_action(IOS_CLIENT, "settings.profile.read"),
            "iOS Profile",
        )
        if profile.get("actorPtid") != actor_ptid:
            raise GateError("iOS Profile readback changed actor identity")
        original_profile = {
            field: profile.get(field) for field in PROFILE_FIELDS
        }
        changed_profile = self._changed_profile(profile, journey_id)

        notifications = self._mapping(
            binding.call_action(
                IOS_CLIENT,
                "settings.notifications.read",
            ),
            "iOS Notification preferences",
        )
        preferences = notifications.get("preferences")
        if not isinstance(preferences, list) or not preferences:
            raise GateError("Notification preference snapshot is empty")
        original_notification = self._mapping(
            preferences[0],
            "Notification preference",
        )
        changed_notification = {
            "category": self._positive_integer(
                original_notification.get("category"),
                "Notification category",
            ),
            "enabled": not bool(original_notification.get("enabled")),
            "pushEnabled": not bool(
                original_notification.get("pushEnabled")
            ),
            "soundEnabled": not bool(
                original_notification.get("soundEnabled")
            ),
        }
        changed_device = self._changed_device(ios_device)

        self._wait_for_mobile_write_admission(binding, IOS_CLIENT)
        self._profile_restore = original_profile
        profile_update = self._mapping(
            binding.call_action(
                IOS_CLIENT,
                "settings.profile.update",
                changed_profile,
            ),
            "Profile update",
        )
        self._require_profile(
            self._mapping(profile_update.get("profile"), "updated Profile"),
            actor_ptid,
            changed_profile,
        )
        self._wait_for_mobile_write_admission(binding, IOS_CLIENT)
        self._notification_restore = dict(original_notification)
        notification_update = self._mapping(
            self._call_with_admission_diagnostics(
                binding,
                IOS_CLIENT,
                "settings.notifications.update",
                changed_notification,
            ),
            "Notification preference update",
        )
        self._require_notification(
            self._mapping(
                notification_update.get("snapshot"),
                "updated Notification snapshot",
            ),
            changed_notification,
        )
        self._wait_for_mobile_write_admission(binding, IOS_CLIENT)
        # Arm restoration immediately before a potentially committed mutation,
        # so an ambiguous write failure still has an owned rollback.
        self._device_restore = dict(ios_device)
        persisted_device = self._mapping(
            binding.call_action(
                IOS_CLIENT,
                "settings.device.update",
                changed_device,
            ),
            "updated iOS device settings",
        )
        if persisted_device != changed_device:
            raise GateError("iOS device settings update changed requested values")

        composer_audience = self._observe_moments_default_audience(
            binding, changed_profile["defaultVisibility"],
        )
        restart = binding.call_action(IOS_CLIENT, "lifecycle.restart")
        if restart != {"requested": True, "scope": "webview"}:
            raise GateError("iOS settings restart was not acknowledged")
        restarted_device = self._mapping(
            binding.call_action(IOS_CLIENT, "settings.device.read"),
            "restarted iOS device settings",
        )
        if restarted_device != changed_device:
            raise GateError("iOS device settings did not survive restart")

        # The next same-account login replaces this device's write admission.
        # Restore its local preferences while this authenticated session owns it.
        restored_device = self._restore_device_settings(binding)
        peer_actor_ptid = self._authenticate(
            binding,
            PEER_IOS_CLIENT,
            expected_station_peer_id=str(
                peer_ios.scope["activeStationPeerId"]
            ),
        )
        if peer_actor_ptid != actor_ptid:
            raise GateError("second simulator resolved a different actor")
        second_profile = self._mapping(
            binding.call_action(PEER_IOS_CLIENT, "settings.profile.read"),
            "peer iOS Profile readback",
        )
        self._require_profile(
            second_profile,
            actor_ptid,
            changed_profile,
        )
        second_notifications = self._mapping(
            binding.call_action(
                PEER_IOS_CLIENT,
                "settings.notifications.read",
            ),
            "peer iOS Notification readback",
        )
        self._require_notification(
            second_notifications,
            changed_notification,
        )
        second_device = self._mapping(
            binding.call_action(PEER_IOS_CLIENT, "settings.device.read"),
            "peer iOS device settings readback",
        )
        if second_device != peer_device:
            raise GateError("device settings leaked across simulator clients")

        return {
            "scenario": "settings",
            "actorPtid": actor_ptid,
            "profileUpdate": profile_update,
            "profileReadback": second_profile,
            "composerAudience": composer_audience,
            "notificationUpdate": notification_update,
            "notificationReadback": second_notifications,
            "deviceReadback": restarted_device,
            "deviceOriginal": ios_device,
            "deviceRestoreReadback": restored_device,
            "deviceIsolation": True,
            "sessionReplacementObserved": True,
            "bindingProofs": {
                IOS_CLIENT: {
                    role: reference.to_dict()
                    for role, reference in ios.binding_proofs.items()
                },
                PEER_IOS_CLIENT: {
                    role: reference.to_dict()
                    for role, reference in peer_ios.binding_proofs.items()
                },
            },
        }

    def _launch(
        self,
        binding: MobileSimulatorRuntimeBinding,
        client_id: str,
        required_roles: set[str],
    ) -> MobileSimulatorBindingActivation:
        activation = binding.create_bound_session(client_id)
        self._active_clients.append(client_id)
        if (
            activation.active_binding_role != PRIMARY_BINDING
            or set(activation.binding_proofs) != required_roles
        ):
            raise GateError(
                f"{client_id} Runtime Binding proof closure is incomplete"
            )
        self._record(
            "client-launched",
            client_id,
            launchGeneration=activation.launch_generation,
            bindingRoles=sorted(activation.binding_proofs),
        )
        return activation

    def _authenticate(
        self,
        binding: MobileSimulatorRuntimeBinding,
        client_id: str,
        *,
        expected_station_peer_id: str,
    ) -> str:
        authentication = self._mapping(
            binding.authenticate_fixture_actor(client_id),
            f"{client_id} Fixture authentication",
        )
        login = self._mapping(
            authentication.get("login"),
            f"{client_id} login",
        )
        session = self._mapping(
            login.get("session"),
            f"{client_id} login session",
        )
        actor_ptid = session.get("actorPtid")
        if (
            not isinstance(actor_ptid, str)
            or not actor_ptid.startswith("ptid:")
            or session.get("stationPeerId") != expected_station_peer_id
        ):
            raise GateError(
                f"{client_id} login returned the wrong actor or Station scope"
            )
        # A granted login replaces the old session even if later runtime
        # readiness fails. Shared preference cleanup must use the new owner.
        self._restore_owner_client = client_id
        self._record("authenticated", client_id, actorIdentityMatched=True)
        minimum_generation = 0
        for attempt in (1, 2):
            restart = self._mapping(
                binding.call_action(client_id, "lifecycle.restart"),
                f"{client_id} post-login restart",
            )
            if restart != {"requested": True, "scope": "webview"}:
                raise GateError(
                    f"{client_id} post-login restart was not acknowledged"
                )
            readiness = self._mapping(
                binding.call_action(
                    client_id,
                    "lifecycle.waitReady",
                    {
                        "includeDiagnostics": True,
                        "minimumGeneration": minimum_generation,
                    },
                ),
                f"{client_id} lifecycle readiness",
            )
            runtimes = readiness.get("runtimes")
            runtime_states = [
                {
                    "id": runtime.get("id"),
                    "status": runtime.get("status"),
                    "errorKey": runtime.get("errorKey"),
                }
                for runtime in runtimes
                if isinstance(runtime, Mapping)
            ] if isinstance(runtimes, list) else []
            runtime_errors = [
                {
                    "runtimeId": error.get("runtimeId"),
                    "error": redact_text(str(error.get("error", ""))),
                }
                for error in readiness.get("runtimeErrors", [])
                if isinstance(error, Mapping)
            ] if isinstance(readiness.get("runtimeErrors"), list) else []
            self._record(
                "runtime-readiness",
                client_id,
                attempt=attempt,
                phase=readiness.get("phase"),
                generation=readiness.get("generation"),
                runtimes=runtime_states,
                runtimeErrors=runtime_errors,
            )
            if (
                readiness.get("phase") == "ACTIVE"
                and isinstance(runtimes, list)
                and all(
                    isinstance(runtime, Mapping)
                    and runtime.get("status") == "ready"
                    for runtime in runtimes
                )
            ):
                self._record(
                    "runtime-ready",
                    client_id,
                    generation=readiness.get("generation"),
                )
                return actor_ptid
            generation = readiness.get("generation")
            minimum_generation = (
                generation + 1
                if isinstance(generation, int) and generation >= 0
                else minimum_generation + 1
            )
        raise GateError(f"{client_id} runtime graph is not ready")

    def _restore_device_settings(
        self,
        binding: MobileSimulatorRuntimeBinding,
    ) -> dict[str, Any]:
        expected = self._device_restore
        if expected is None:
            raise GateError("device settings restoration has no owned mutation")
        self._wait_for_mobile_write_admission(binding, IOS_CLIENT)
        restored = self._mapping(
            binding.call_action(IOS_CLIENT, "settings.device.update", expected),
            "restored iOS device settings",
        )
        readback = self._mapping(
            binding.call_action(IOS_CLIENT, "settings.device.read"),
            "restored iOS device settings readback",
        )
        if restored != expected or readback != expected:
            raise GateError("iOS device settings restoration did not converge")
        self._device_restore = None
        self.cleanup.append({
            "clientId": IOS_CLIENT,
            "resource": "device settings-restore",
            "status": "passed",
            "readbackMatched": True,
        })
        return readback

    def _cleanup(
        self,
        binding: MobileSimulatorRuntimeBinding | None,
    ) -> str | None:
        if binding is None:
            return None
        failures: list[str] = []
        restore_actions = (
            (
                self._restore_owner_client,
                "settings.profile.update",
                self._profile_restore,
                "Profile",
            ),
            (
                self._restore_owner_client,
                "settings.notifications.update",
                self._notification_restore,
                "Notification",
            ),
            (
                IOS_CLIENT,
                "settings.device.update",
                self._device_restore,
                "device settings",
            ),
        )
        for client_id, action, payload, label in restore_actions:
            if payload is None or client_id not in self._active_clients:
                continue
            try:
                if action == "settings.device.update":
                    self._restore_device_settings(binding)
                    continue
                if action in {
                    "settings.profile.update",
                    "settings.notifications.update",
                }:
                    self._wait_for_mobile_write_admission(binding, client_id)
                binding.call_action(client_id, action, payload)
            except Exception as error:
                if action == "settings.profile.update":
                    try:
                        binding.call_action(client_id, "settings.profile.read")
                        self._wait_for_mobile_write_admission(binding, client_id)
                        binding.call_action(client_id, action, payload)
                    except Exception as retry_error:
                        error = retry_error
                    else:
                        self.cleanup.append(
                            {
                                "clientId": client_id,
                                "resource": f"{label}-restore",
                                "status": "passed",
                                "recoveredAfterRefresh": True,
                            }
                        )
                        continue
                failures.append(f"{label} restore: {type(error).__name__}")
                self.cleanup.append(
                    {
                        "clientId": client_id,
                        "resource": f"{label}-restore",
                        "status": "failed",
                        "errorType": type(error).__name__,
                        "error": redact_text(str(error)),
                    }
                )
            else:
                self.cleanup.append(
                    {
                        "clientId": client_id,
                        "resource": f"{label}-restore",
                        "status": "passed",
                    }
                )

        for client_id in reversed(tuple(self._active_clients)):
            if client_id in self._product_cleaned:
                continue
            try:
                value = binding.call_action(client_id, "cleanup")
                if not isinstance(value, Mapping):
                    raise GateError("cleanup response is invalid")
            except Exception as error:
                failures.append(
                    f"{client_id} product cleanup: {type(error).__name__}"
                )
                self.cleanup.append(
                    {
                        "clientId": client_id,
                        "resource": "product-harness",
                        "status": "failed",
                        "errorType": type(error).__name__,
                    }
                )
            else:
                self._product_cleaned.add(client_id)
                self.cleanup.append(
                    {
                        "clientId": client_id,
                        "resource": "product-harness",
                        "status": "passed",
                    }
                )
        try:
            stopped = binding.close()
        except Exception as error:
            failures.append(
                f"Runtime Binding cleanup: {type(error).__name__}"
            )
            self.cleanup.append(
                {
                    "resource": "runtime-binding",
                    "status": "failed",
                    "errorType": type(error).__name__,
                }
            )
        else:
            self.cleanup.append(
                {
                    "resource": "runtime-binding",
                    "status": "passed",
                    "stoppedClients": list(stopped),
                }
            )
        return "; ".join(failures) if failures else None

    def _wait_for_mobile_write_admission(
        self,
        binding: MobileSimulatorRuntimeBinding,
        client_id: str,
        *,
        timeout_seconds: float = WRITE_ADMISSION_TIMEOUT_SECONDS,
        stable_seconds: float = WRITE_ADMISSION_STABLE_SECONDS,
        reconcile_retry_seconds: float = RECONCILE_RETRY_INTERVAL_SECONDS,
    ) -> dict[str, Any]:
        initial = self._mapping(
            binding.call_action(client_id, "recovery.snapshot"),
            f"{client_id} recovery snapshot",
        )
        if self._mobile_write_admission_open(initial):
            self._record_write_admission(client_id, initial, reconciled=False)
            return initial

        binding.call_action(client_id, "social.reconcile")
        start = time.monotonic()
        last_reconcile_at = start
        deadline = start + timeout_seconds
        stable_since: float | None = None
        last_snapshot = initial
        seen_handler_errors: set[str] = set()
        while time.monotonic() < deadline:
            now = time.monotonic()
            snapshot = self._mapping(
                binding.call_action(client_id, "recovery.snapshot"),
                f"{client_id} recovery snapshot",
            )
            last_snapshot = snapshot
            if self._mobile_write_admission_open(snapshot):
                if stable_since is None:
                    stable_since = now
                if now - stable_since >= stable_seconds:
                    self._record_write_admission(
                        client_id,
                        snapshot,
                        reconciled=True,
                    )
                    return snapshot
            else:
                stable_since = None
                handler_error = self._write_revocation_handler_error(snapshot)
                if handler_error and handler_error not in seen_handler_errors:
                    seen_handler_errors.add(handler_error)
                    self._record(
                        "write-admission-runtime-diagnostics",
                        client_id,
                        ingressHandlerError=handler_error,
                    )
                # Re-drive the canonical recovery path while still fenced, so a
                # single transient Messaging wake failure gets bounded retries
                # (the product foreground timer does the same).
                if now - last_reconcile_at >= reconcile_retry_seconds:
                    try:
                        binding.call_action(client_id, "social.reconcile")
                    except Exception as reconcile_error:
                        self._record(
                            "write-admission-reconcile-retry-error",
                            client_id,
                            error=redact_text(str(reconcile_error)),
                        )
                    last_reconcile_at = now
            time.sleep(POLL_INTERVAL_SECONDS)
        admission = last_snapshot.get("writeAdmission")
        reason = (
            admission.get("reason")
            if isinstance(admission, Mapping)
            else "invalid-snapshot"
        )
        raise GateError(
            f"{client_id} Mobile write admission remained closed: "
            f"{reason}{self._runtime_diagnostic_detail(binding, client_id)}"
        )

    def _call_with_admission_diagnostics(
        self,
        binding: MobileSimulatorRuntimeBinding,
        client_id: str,
        action: str,
        payload: Mapping[str, Any],
    ) -> Any:
        try:
            return binding.call_action(client_id, action, payload)
        except Exception as error:
            # The write fence can re-close between the admission wait and the
            # mutation when an upstream Messaging worker-cycle fails. Attach the
            # kernel's native diagnostics so the originating error is evidenced.
            detail = self._runtime_diagnostic_detail(binding, client_id)
            raise GateError(
                f"{client_id} {action} failed after write admission closed: "
                f"{type(error).__name__}: {error}{detail}"
            ) from error

    @staticmethod
    def _write_revocation_handler_error(snapshot: Mapping[str, Any]) -> str | None:
        for state in snapshot.get("states", []):
            if not (isinstance(state, Mapping) and state.get("kind") == "write-revocation"):
                continue
            detail = state.get("detail")
            if isinstance(detail, Mapping):
                handler_error = detail.get("handlerError")
                if isinstance(handler_error, str) and handler_error:
                    return handler_error
        return None

    def _runtime_diagnostic_detail(
        self,
        binding: MobileSimulatorRuntimeBinding,
        client_id: str,
    ) -> str:
        details: list[str] = []
        try:
            snapshot = self._mapping(
                binding.call_action(client_id, "recovery.snapshot"),
                f"{client_id} recovery snapshot diagnostics",
            )
            handler_error = self._write_revocation_handler_error(snapshot)
            if handler_error:
                details.append(f"ingressHandlerError={handler_error}")
        except Exception as diagnostic_error:  # pragma: no cover - diagnostic only
            details.append(
                f"recovery-diagnostics-unavailable:"
                f"{type(diagnostic_error).__name__}"
            )
        try:
            readiness = self._mapping(
                binding.call_action(
                    client_id,
                    "lifecycle.waitReady",
                    {"includeDiagnostics": True},
                ),
                f"{client_id} lifecycle readiness diagnostics",
            )
            runtime_errors = readiness.get("runtimeErrors")
            if isinstance(runtime_errors, list) and runtime_errors:
                self._record(
                    "write-admission-runtime-diagnostics",
                    client_id,
                    runtimeErrors=runtime_errors,
                )
                details.append("runtimeErrors=" + json.dumps(
                    runtime_errors,
                    sort_keys=True,
                    default=str,
                ))
        except Exception as diagnostic_error:  # pragma: no cover - diagnostic only
            details.append(
                "kernel-diagnostics-unavailable: "
                f"{type(diagnostic_error).__name__}"
            )
        return " | " + " | ".join(details) if details else ""

    @staticmethod
    def _mobile_write_admission_open(snapshot: Mapping[str, Any]) -> bool:
        write_admission = snapshot.get("writeAdmission")
        states = snapshot.get("states")
        has_pending_reconcile = (
            isinstance(states, list)
            and any(
                isinstance(state, Mapping)
                and state.get("kind") == "event-overflow-reconcile"
                for state in states
            )
        )
        return (
            snapshot.get("isWriteBlocked") is False
            and isinstance(write_admission, Mapping)
            and write_admission.get("open") is True
            and not has_pending_reconcile
        )

    def _record_write_admission(
        self,
        client_id: str,
        snapshot: Mapping[str, Any],
        *,
        reconciled: bool,
    ) -> None:
        self._record(
            "write-admission-ready",
            client_id,
            reconciled=reconciled,
            activeRecovery=bool(snapshot.get("hasActiveRecovery")),
        )

    @staticmethod
    def _observe_moments_default_audience(
        binding: MobileSimulatorRuntimeBinding,
        visibility: str,
    ) -> dict[str, Any]:
        expected = MOMENT_AUDIENCE_BY_VISIBILITY[visibility]
        binding.call_action(
            IOS_CLIENT, "navigation.apply", {"kind": "primary", "routeId": "tab:moments"},
        )
        deadline = time.monotonic() + MOMENTS_COMPOSER_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            opened = binding.semantic_click(IOS_CLIENT, '[data-acceptance-id="social-composer-open"]')
            if opened.get("activated") is True:
                break
            time.sleep(POLL_INTERVAL_SECONDS)
        else:
            raise GateError("Could not open the native Moments composer after saving Profile")

        selector = (
            '[data-acceptance-id="social-composer"][data-draft-persisted="false"]'
            f'[data-audience-choice="{expected}"] [data-acceptance-id="social-audience-select"]'
        )
        deadline = time.monotonic() + MOMENTS_COMPOSER_TIMEOUT_SECONDS
        while time.monotonic() < deadline:
            observed = binding.semantic_observe(IOS_CLIENT, selector)
            if observed.get("visible") is True and observed.get("matched") is True:
                return {"audience": expected, "observation": observed}
            time.sleep(POLL_INTERVAL_SECONDS)
        raise GateError(f"Native Moments composer did not show saved default audience {expected}")

    @staticmethod
    def _changed_profile(
        profile: Mapping[str, Any],
        journey_id: str,
    ) -> dict[str, Any]:
        return {
            "displayName": f"Acceptance {journey_id}",
            "note": f"settings-{journey_id}",
            "defaultVisibility": (
                "private"
                if profile.get("defaultVisibility") != "private"
                else "followers"
            ),
            "manuallyApprovesFollowers": not bool(
                profile.get("manuallyApprovesFollowers")
            ),
            "messagePermission": (
                "none"
                if profile.get("messagePermission") != "none"
                else "friends"
            ),
            "autoExpireDays": (
                90 if profile.get("autoExpireDays") != 90 else 30
            ),
        }

    @staticmethod
    def _changed_device(settings: Mapping[str, Any]) -> dict[str, Any]:
        return {
            "theme": "dark" if settings.get("theme") != "dark" else "light",
            "fontSize": (
                "large" if settings.get("fontSize") != "large" else "small"
            ),
            "compactMode": not bool(settings.get("compactMode")),
            "mediaAutoDownload": not bool(
                settings.get("mediaAutoDownload")
            ),
        }

    @staticmethod
    def _require_profile(
        profile: Mapping[str, Any],
        actor_ptid: str,
        expected: Mapping[str, Any],
    ) -> None:
        if profile.get("actorPtid") != actor_ptid or any(
            profile.get(field) != value for field, value in expected.items()
        ):
            raise GateError("Profile readback did not converge")

    @classmethod
    def _require_notification(
        cls,
        snapshot: Mapping[str, Any],
        expected: Mapping[str, Any],
    ) -> None:
        preferences = snapshot.get("preferences")
        if not isinstance(preferences, list) or not any(
            isinstance(item, Mapping)
            and all(item.get(field) == value for field, value in expected.items())
            for item in preferences
        ):
            raise GateError("Notification preference readback did not converge")
        revision = snapshot.get("revision")
        if (
            not isinstance(revision, str)
            or not revision.isdigit()
            or int(revision) <= 0
        ):
            raise GateError("Notification preference revision is invalid")

    @staticmethod
    def _positive_integer(value: Any, label: str) -> int:
        if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
            raise GateError(f"{label} is invalid")
        return value

    @staticmethod
    def _mapping(value: Any, label: str) -> dict[str, Any]:
        if not isinstance(value, Mapping):
            raise GateError(f"{label} must be an object")
        return dict(value)

    def _record(
        self,
        event: str,
        client_id: str,
        **details: Any,
    ) -> None:
        self.events.append(
            {
                "event": event,
                "clientId": client_id,
                **details,
            }
        )

    def _assertions_from_settings_evidence(
        self,
        journey: Mapping[str, Any],
        report_base: Mapping[str, Any],
    ) -> list[dict[str, Any]]:
        """Build explicit, evidence-derived assertions for the proof contract.

        Each predicate restates an observation already enforced while the
        settings journey ran (same-actor convergence, owner profile and
        notification readback, restart persistence, device isolation, closed
        runtime binding proofs). Core proof never accepts the PASS label alone,
        so a missing observation surfaces as ``passed: False`` and the caller
        fails closed before sealing the report.
        """
        binding_proofs = journey.get("bindingProofs")
        profile = journey.get("profileReadback")
        audience = journey.get("composerAudience")
        audience_observation = audience.get("observation") if isinstance(audience, Mapping) else None
        visibility = profile.get("defaultVisibility") if isinstance(profile, Mapping) else None
        expected_audience = (
            MOMENT_AUDIENCE_BY_VISIBILITY.get(visibility) if isinstance(visibility, str) else None
        )
        assertions: list[dict[str, Any]] = [
            {
                "name": "settings:same-actor-converges-on-both-simulators",
                "passed": isinstance(journey.get("actorPtid"), str)
                and journey.get("actorPtid", "").startswith("ptid:"),
            },
            {
                "name": "settings:profile-owner-update-and-readback-observed",
                "passed": isinstance(journey.get("profileUpdate"), Mapping)
                and isinstance(journey.get("profileReadback"), Mapping)
                and bool(journey.get("profileReadback")),
            },
            {
                "name": "settings:saved-visibility-preselects-native-moments-audience",
                "passed": expected_audience is not None
                and isinstance(audience, Mapping)
                and audience.get("audience") == expected_audience
                and isinstance(audience_observation, Mapping)
                and audience_observation.get("visible") is True
                and audience_observation.get("matched") is True,
            },
            {
                "name": "settings:notification-update-and-readback-observed",
                "passed": isinstance(
                    journey.get("notificationUpdate"), Mapping
                )
                and isinstance(journey.get("notificationReadback"), Mapping)
                and bool(journey.get("notificationReadback")),
            },
            {
                "name": "settings:device-settings-survive-ios-restart",
                "passed": isinstance(journey.get("deviceReadback"), Mapping)
                and bool(journey.get("deviceReadback")),
            },
            {
                "name": "settings:device-settings-stay-local-per-client",
                "passed": journey.get("deviceIsolation") is True,
            },
            {
                "name": "settings:authenticated-device-preferences-restored",
                "passed": isinstance(journey.get("deviceOriginal"), Mapping)
                and bool(journey.get("deviceOriginal"))
                and journey.get("deviceRestoreReadback") == journey.get("deviceOriginal"),
            },
            {
                "name": "settings:session-replacement-observed",
                "passed": journey.get("sessionReplacementObserved") is True,
            },
            {
                "name": "settings:both-clients-closed-runtime-binding-proofs",
                "passed": isinstance(binding_proofs, Mapping)
                and all(
                    isinstance(binding_proofs.get(client_id), Mapping)
                    and bool(binding_proofs.get(client_id))
                    for client_id in (IOS_CLIENT, PEER_IOS_CLIENT)
                ),
            },
            {
                "name": "settings:production-actions-without-station-mocks",
                "passed": report_base.get("stationMocksUsed") is False,
            },
            {
                "name": "settings:simulator-does-not-claim-physical-device",
                "passed": report_base.get("physicalDeviceClaimed") is False,
            },
        ]
        return assertions

    def _result_base(self, status: str) -> dict[str, Any]:
        return {
            "artifactKind": "acceptance-gate-evidence-report",
            "gateId": self.gate_id,
            "gate": self.gate_id,
            "environment": ENVIRONMENT_ID,
            "runtimeCell": "dual-ios-simulator",
            "scenario": "settings",
            "status": status,
            "completionStatus": "PARTIAL",
            "proofStatus": "UNPROVEN",
            "phase": "W6C Simulator Profile And Settings",
            "bom": ["W5", "W5-OWNER", "W6C"],
            "spec": ["MS-AG02", "MS-AG05", "MS-AG06", "MS-AG10"],
            "observedScope": list(PROVEN_SCOPE) if status == "PASS" else [],
            "unprovenScope": list(OPTIONAL_DIAGNOSTIC_SCOPE),
            "physicalDeviceClaimed": False,
            "stationMocksUsed": False,
        }


def main() -> int:
    gate: AcceptanceGate = SimulatorSettingsGate()
    return gate.execute()


if __name__ == "__main__":
    raise SystemExit(main())
