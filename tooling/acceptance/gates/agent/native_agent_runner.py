#!/usr/bin/env python3
"""Native Tauri Agent acceptance runner.

Each journey consumes the provisioned approved-profile runtime and writes evidence
through the external Acceptance Evidence Store. Stream resilience additionally
injects a real transport fault between Desktop and Station.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Mapping
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
import urllib.request

REPO_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(REPO_ROOT))

from tooling.acceptance.core import (
    ArtifactRef,
    ArtifactSession,
    EvidenceStore,
    current_artifact_ref,
    load_json_artifact,
    load_runtime_manifest,
    require_runtime_service,
)
from tooling.acceptance.core.harness import call_async_harness
from tooling.acceptance.core.suite_runtime import RuntimeReuseContract, SuiteRuntimeLedger
from tooling.acceptance.core.provisioner import (
    load_env_file,
    resolve_machine_profile_environment,
)
from tooling.acceptance.drivers.tauri import LocalTauriLauncher, MakeDesktopLauncher, TauriSession
from tooling.acceptance.drivers.native import (
    NativeLaunchOptions,
    NativeKey,
    NativeModifier,
    resolve_native_desktop_runtime,
)
from tooling.acceptance.gates.agent.capability_binding_development import (
    OPERATION_SCENARIO_IDENTITY_FIXTURE,
    seed_native_actor_identity,
)
from tooling.acceptance.gates.agent.foundation_direct_adapter import (
    DirectRuntimeProbeInput,
)
from tooling.acceptance.gates.agent.foundation_group_one_probe import (
    assert_group_one_capture,
)
from tooling.acceptance.gates.agent.governed_tool_development import (
    OpenAIProviderFixture,
    RemoteProviderBridge,
)
from tooling.acceptance.gates.agent.mcp_lifecycle_development import (
    MCP_BLOCK_ON_LAUNCH,
    MCP_FIXTURE_SCRIPT,
    MCP_RESULT_TEXT,
    MCP_TOOL_NAME,
    inspect_mcp_fixture,
)
from tooling.acceptance.gates.agent.tcp_fault_proxy import TcpFaultProxy
from tooling.acceptance.gates.agent.chat_station_origin import ChatStationOrigin
from tooling.acceptance.gates.agent.chat_identity_fixture import resolve_chat_identity_fixture
from tooling.acceptance.gates.agent.workspace_read_journey import run_workspace_read
from tooling.acceptance.gates.agent.workspace_artifact_journey import (
    finish_workspace_artifact_suite,
    prepare_workspace_artifact_suite,
    record_workspace_artifact_client,
    run_workspace_artifact,
)
from tooling.acceptance.gates.agent.workspace_diff_journey import run_workspace_diff
from tooling.acceptance.gates.agent.workspace_command_journey import run_workspace_command
from tooling.acceptance.gates.agent.workspace_order_journey import run_workspace_order


GATE_BY_JOURNEY = {
    "scheduler": "agent-scheduler-e2e",
    "chat-profile": "agent-chat-profile-native",
    "chat-models": "agent-chat-models-native",
    "chat-topics": "agent-chat-topics-native",
    "chat-conversation": "agent-chat-conversation-native",
    "chat-layout": "agent-chat-layout-native",
    "chat-workspace": "agent-chat-workspace-native",
    "chat-commands": "agent-slash-command-native-e2e",
    "chat-attribution": "agent-context-projection-native-e2e",
    "depth-linux": "agent-depth-linux-native-e2e",
    "agent-definition": "agent-definition-roundtrip-native-e2e",
    "turn": "agent-native-turn-e2e",
    "first-turn": "agent-first-turn-native-e2e",
    "computer-use": "agent-computer-use-native-e2e",
    "workspace-read": "agent-workspace-read-native-e2e",
    "workspace-artifact": "agent-workspace-artifact-native-e2e",
    "workspace-diff": "agent-workspace-diff-native-e2e",
    "workspace-command": "agent-workspace-command-native-e2e",
    "workspace-order": "agent-workspace-order-native-e2e",
    "workspace-stop": "agent-workspace-stop-native-e2e",
    "window-close-restore": "agent-window-close-restore-native-development",
    "rate-limit-retry": "agent-rate-limit-retry-native-development",
    "topic-model-scope": "agent-topic-model-scope-native-development",
    "queue-edit": "agent-queue-edit-native-development",
    "agent-delete-scope": "agent-delete-scope-native-development",
    "context-compaction": "agent-context-compaction-native-development",
    "skill-zip-scope": "agent-skill-zip-scope-native-development",
    "browser-screenshot-scope": "agent-browser-screenshot-scope-native-development",
    "browser-dock-input": "agent-browser-dock-input-native-development",
    "topic-isolation": "agent-topic-isolation-native-e2e",
    "clarification-restore": "agent-clarification-restore-native-e2e",
    "mcp-binding-revocation": "agent-mcp-binding-revocation-native-e2e",
    "cli-provider": "agent-cli-provider-primary-native-e2e",
    "core-lifecycle": "agent-core-lifecycle-native-e2e",
    "minimum-usable-chat": "agent-minimum-usable-chat-native-e2e",
    "stream-resilience": "agent-stream-resilience-e2e",
    "attachment": "agent-attachment-e2e",
}
WORKSPACE_JOURNEYS = frozenset({
    "workspace-read", "workspace-artifact", "workspace-diff", "workspace-command", "workspace-order",
    "workspace-stop", "window-close-restore", "agent-delete-scope", "queue-edit", "topic-model-scope",
})
RETAINED_DEVICE_JOURNEYS = WORKSPACE_JOURNEYS | {
    "mcp-binding-revocation", "browser-screenshot-scope", "browser-dock-input", "computer-use",
} | ({"rate-limit-retry"} if os.environ.get("PT_U13_SCENARIO") in {
    "receipt-cold-restart", "turn-direction-boundary",
} else set())
DIRECT_DEVELOPMENT_JOURNEYS = WORKSPACE_JOURNEYS | {
    "scheduler",
    "first-turn", "computer-use", "topic-isolation", "clarification-restore", "mcp-binding-revocation", "rate-limit-retry",
    "context-compaction", "skill-zip-scope", "browser-screenshot-scope", "browser-dock-input", "topic-model-scope",
    "cli-provider",
}
# These selectors are the integration contract with the Agent workbench UI.
# Keep lifecycle-specific selectors here so a parallel UI lane can bind them
# without changing journey semantics or scattering fallback selectors.
CORE_LIFECYCLE_SELECTORS = {
    "create": "[data-pt-agent-create]",
    "row": '[data-pt-agent-row][data-pt-agent-id="{agent_id}"]',
    "menu": '[data-pt-agent-menu][data-pt-agent-id="{agent_id}"]',
    "menu_action": (
        '[data-pt-agent-menu-action="{action}"]'
        '[data-pt-agent-id="{agent_id}"]'
    ),
    "profile": '[data-pt-agent-profile="{agent_id}"]',
    "profile_any": "[data-pt-agent-profile]",
    "profile_back": "[data-pt-agent-profile-back]",
    "profile_title": '[data-pt-agent-profile-title="{agent_id}"]',
    "profile_saved": (
        '[data-pt-agent-profile-save-state="saved"]'
        '[data-pt-agent-id="{agent_id}"]'
    ),
    "session_start": "[data-pt-agent-session-start]",
    "topic_error": "[data-pt-agent-topic-load-error]",
    "topic_retry": "[data-pt-agent-topic-load-retry]",
    "composer": "[data-pt-agent-composer]",
    "confirm_delete": '[data-pt-agent-delete-confirm="{agent_id}"]',
}
APPROVED_PROFILE = os.environ.get("PT_ACCEPTANCE_APPROVED_PROFILE", "one")
CHAT_APPROVED_PROFILE = os.environ.get("PT_ACCEPTANCE_APPROVED_PROFILE", "one-slave")
CORE_LIFECYCLE_PROFILE = "two"
CLI_PROVIDER_PROFILE = os.environ.get("PT_ACCEPTANCE_APPROVED_PROFILE", "one")
MINIMUM_USABLE_CHAT_PROFILE = "two"
WAIT_TICK = threading.Event()
DEFAULT_TIMEOUT = float(os.environ.get("PT_AGENT_NATIVE_STEP_TIMEOUT_SECONDS", "120"))
# Match StationTransportPolicy::TurnExecution's 300 s budget and 5 s response margin.
LIVE_TURN_TIMEOUT = 305.0


# #region debug-point A-D:c08-station-latency
def report_c08_latency_debug(
    hypothesis_id: str,
    message: str,
    data: Mapping[str, object],
) -> None:
    try:
        debug_env = load_env_file(
            REPO_ROOT / ".dbg" / "c08-station-latency.env"
        )
        endpoint = debug_env.get("DEBUG_SERVER_URL", "")
        session_id = debug_env.get(
            "DEBUG_SESSION_ID",
            "c08-station-latency",
        )
        if not endpoint:
            return
        request = urllib.request.Request(
            endpoint,
            data=json.dumps(
                {
                    "sessionId": session_id,
                    "runId": os.environ.get(
                        "PT_C08_DEBUG_RUN_ID",
                        "pre-fix",
                    ),
                    "hypothesisId": hypothesis_id,
                    "location": "native_agent_runner.py",
                    "msg": f"[DEBUG] {message}",
                    "data": dict(data),
                    "ts": time.time_ns() // 1_000_000,
                }
            ).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=0.25):
            pass
    except Exception:
        pass
# #endregion


class JourneyError(RuntimeError):
    """Fail-closed product journey error."""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise JourneyError(message)


def active_direct_station_multiaddr(result: Mapping[str, Any]) -> str:
    data = result.get("data")
    status = data.get("status") if isinstance(data, Mapping) else None
    try:
        state = json.loads(status) if isinstance(status, str) else None
    except json.JSONDecodeError as error:
        raise JourneyError("station_list returned invalid status JSON") from error
    require(isinstance(state, Mapping), "station_list returned no state")
    active_peer_id = str(state.get("active_station_peer_id") or "").strip()
    entries = state.get("entries")
    require(
        bool(active_peer_id) and isinstance(entries, list),
        "active Station route is unavailable",
    )
    active_entries = [
        entry
        for entry in entries
        if isinstance(entry, Mapping)
        and entry.get("station_peer_id") == active_peer_id
    ]
    require(
        len(active_entries) == 1,
        "active Station identity is ambiguous",
    )
    entry = active_entries[0]
    active_route_id = str(entry.get("active_route_id") or "").strip()
    routes = entry.get("routes")
    require(
        bool(active_route_id) and isinstance(routes, list),
        "active Station route is unavailable",
    )
    active_routes = [
        route
        for route in routes
        if isinstance(route, Mapping)
        and route.get("route_id") == active_route_id
    ]
    require(
        len(active_routes) == 1
        and active_routes[0].get("route_type") == "direct",
        "Station fault injection requires one active Direct route",
    )
    addresses = active_routes[0].get("addresses")
    direct_addresses = (
        [
            address
            for address in addresses
            if isinstance(address, str)
            and "/p2p-circuit/" not in address
            and "/tcp/" in address
            and "/p2p/" in address
        ]
        if isinstance(addresses, list)
        else []
    )
    require(
        len(direct_addresses) == 1,
        "active Station Direct route must expose one TCP multiaddr",
    )
    return direct_addresses[0]


MODEL_RUNTIME_CAPABILITY_IDS = frozenset({
    "text-input",
    "image-input",
    "file-input",
    "audio-input",
    "text-output",
    "image-output",
    "structured-output",
    "streaming",
    "reasoning",
    "prompt-cache",
    "external-resume",
    "native-tools",
    "parallel-tools",
    "local-bridge",
})


def model_capability_config(
    flags: Mapping[str, bool],
) -> dict[str, dict[str, bool]]:
    unknown = sorted(set(flags) - MODEL_RUNTIME_CAPABILITY_IDS)
    require(not unknown, f"unknown runtime model capabilities: {unknown}")
    require(
        all(type(enabled) is bool for enabled in flags.values()),
        "runtime model capability flags must be boolean",
    )
    return {"flags": dict(flags)}


def approved_profile_for_journey(journey: str) -> str:
    if journey in {"chat-commands", "chat-attribution"}:
        return CORE_LIFECYCLE_PROFILE
    if journey == "depth-linux":
        return CORE_LIFECYCLE_PROFILE
    if journey.startswith("chat-"):
        return CHAT_APPROVED_PROFILE
    if journey == "agent-definition":
        return CORE_LIFECYCLE_PROFILE
    if journey == "minimum-usable-chat":
        return MINIMUM_USABLE_CHAT_PROFILE
    if journey == "core-lifecycle":
        return CORE_LIFECYCLE_PROFILE
    if journey == "cli-provider":
        return CLI_PROVIDER_PROFILE
    return APPROVED_PROFILE


def provider_configuration_required_for_journey(journey: str) -> bool:
    if journey.startswith("chat-"):
        return False
    return journey not in {
        "agent-definition",
        "cli-provider",
        "core-lifecycle",
        "depth-linux",
        "minimum-usable-chat",
        *DIRECT_DEVELOPMENT_JOURNEYS,
    }


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def wait_until(
    predicate: Callable[[], Any],
    description: str,
    timeout: float = DEFAULT_TIMEOUT,
    interval: float = 0.2,
) -> Any:
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            value = predicate()
            if value:
                return value
        except JourneyError:
            raise
        except Exception as error:  # noqa: BLE001 - retained for Gate diagnostics.
            last_error = error
        WAIT_TICK.wait(min(interval, max(0.0, deadline - time.monotonic())))
    suffix = f"; last error: {last_error}" if last_error else ""
    raise JourneyError(f"timed out waiting for {description}{suffix}")


def port_open(port: int) -> bool:
    with socket.socket() as probe:
        return probe.connect_ex(("127.0.0.1", port)) == 0


class AgentNativeJourney:
    def __init__(self, journey: str) -> None:
        self.journey = journey
        self.gate_id = GATE_BY_JOURNEY[journey]
        self.approved_profile = approved_profile_for_journey(journey)
        manifest_value = os.environ.get("PT_ACCEPTANCE_RUNTIME_MANIFEST", "").strip()
        require(bool(manifest_value), "PT_ACCEPTANCE_RUNTIME_MANIFEST is required")
        self.runtime_manifest_path = Path(manifest_value)
        self.runtime_manifest = load_runtime_manifest(
            self.runtime_manifest_path,
            self.gate_id,
        )
        self.runtime_manifest_ref = current_artifact_ref(
            "runtime/environment-manifest.json",
            repo_root=REPO_ROOT,
        ).to_dict()
        require(
            self.runtime_manifest.get("profile", {}).get("resolvedName")
            == self.approved_profile,
            f"{self.gate_id} requires the approved {self.approved_profile} profile",
        )
        clients = self.runtime_manifest.get("clients")
        require(
            isinstance(clients, list) and len(clients) == 1,
            f"{self.gate_id} requires exactly one isolated native client",
        )
        self.client = clients[0]
        require(isinstance(self.client, dict), "runtime client entry must be an object")
        station = require_runtime_service(
            self.runtime_manifest,
            "station",
            "station",
        )
        self.station_url = str(station.get("endpoint") or "").rstrip("/")
        require(bool(self.station_url), "runtime Station URL is required")

        self.evidence_store = EvidenceStore.from_environment(
            repo_root=REPO_ROOT,
            worktree=REPO_ROOT,
        )
        actor_ref = ArtifactRef.from_dict(
            self.runtime_manifest.get("actorManifest") or {}
        )
        actor_manifest = load_json_artifact(
            self.evidence_store.resolve(actor_ref),
            "acceptance-actor-manifest",
        )
        actors = actor_manifest.get("actors")
        required_roles = ("charlie", "alice") if journey in {
            "topic-isolation", "skill-zip-scope", "workspace-order", "browser-screenshot-scope",
        } else ()
        require(
            isinstance(actors, list) and len(actors) == (len(required_roles) or 1)
            and all(isinstance(entry, dict) for entry in actors),
            "unexpected native actor manifest",
        )
        if required_roles:
            require(
                tuple(entry.get("role") for entry in actors) == required_roles
                and len({entry.get("ptid") for entry in actors}) == len(required_roles),
                "Topic isolation requires distinct reviewed Profile actors",
            )
        self.secondary_actor = actors[1] if required_roles else None
        actor = actors[0]
        require(isinstance(actor, dict), "actor manifest entry must be an object")
        account_ref = str(actor.get("accountRef") or "")
        require(
            account_ref.startswith("station-account:"),
            "actor accountRef must be Station-owned",
        )
        self.email = account_ref.removeprefix("station-account:")
        self.actor_ptid = str(actor.get("ptid") or "")
        require(
            self.actor_ptid.startswith("ptid:"),
            "actor manifest requires the canonical Station actor identity",
        )
        credential_refs = actor_manifest.get("credentialRefs")
        require(
            isinstance(credential_refs, list)
            and "profile:CHAT_NATIVE_DEMO_PASSWORD" in credential_refs,
            "actor manifest requires the approved profile credential reference",
        )

        profile_name, _, _, self.profile_env = (
            resolve_machine_profile_environment(REPO_ROOT)
        )
        require(
            profile_name == self.approved_profile
            and self.profile_env.get("PT_DEV_PROFILE") == self.approved_profile,
            "active profile identity changed after provisioning",
        )
        self.password = self.profile_env.get(
            "CHAT_NATIVE_DEMO_PASSWORD",
            "",
        )
        require(
            bool(self.password),
            "approved profile is missing CHAT_NATIVE_DEMO_PASSWORD",
        )
        self.provider_id = self.profile_env.get("PT_AGENT_PROVIDER_ID", "").strip()
        self.provider_key = self.profile_env.get(
            "PT_AGENT_PROVIDER_API_KEY",
            "",
        )
        self.model_id = self.profile_env.get(
            "PT_AGENT_DEFAULT_MODEL_ID",
            "",
        ).strip()
        self.provider_base_url = self.profile_env.get(
            "PT_AGENT_PROVIDER_BASE_URL",
            "",
        ).strip()
        self.provider_configuration_required = (
            provider_configuration_required_for_journey(journey)
        )
        if self.provider_configuration_required:
            require(
                bool(self.provider_id),
                "approved profile is missing PT_AGENT_PROVIDER_ID",
            )
            require(
                bool(self.model_id),
                "approved profile is missing PT_AGENT_DEFAULT_MODEL_ID",
            )
            require(
                bool(self.provider_base_url),
                "approved profile is missing PT_AGENT_PROVIDER_BASE_URL",
            )
            require(
                bool(self.provider_key),
                "approved profile is missing PT_AGENT_PROVIDER_API_KEY",
            )

        self.gateway_port = int(self.client.get("gateway_port") or 0)
        self.renderer_port = int(self.client.get("renderer_port") or 0)
        self.webdriver_port = int(self.client.get("webdriver_port") or 0)
        self.storage_root = Path(str(self.client.get("storage_root") or ""))
        require(
            all((self.gateway_port, self.renderer_port, self.webdriver_port)),
            "runtime client ports are incomplete",
        )
        require(str(self.storage_root), "runtime client storage root is missing")
        self.run_root = self.storage_root.parent
        self._configure_actor_identity_root(actor_manifest)
        self.runtime_profile = self.run_root / f"{self.approved_profile}.env"
        self.desktop_log = self.run_root / "desktop.log"
        self.proxy = (
            TcpFaultProxy.from_url(self.station_url)
            if self.station_url.startswith("http://")
            and not journey.startswith("chat-")
            and journey not in DIRECT_DEVELOPMENT_JOURNEYS
            else None
        )
        self.station_transport_url = (
            self.proxy.url if self.proxy is not None else self.station_url
        )
        self.client_station_transport_url = self.station_transport_url
        self.chat_station_origin: ChatStationOrigin | None = None
        report_c08_latency_debug(
            "A-B",
            "transport-selected",
            {
                "journey": journey,
                "transportKind": (
                    "fault-proxy" if self.proxy is not None else "direct"
                ),
                "sourceCommit": self.runtime_manifest.get("source", {}).get(
                    "commit",
                    "",
                ),
            },
        )
        self.tauri_driver: TauriSession | None = None
        self.runtime_binding: Any = None
        self.station_transport_override: Any = None
        self.direct_fault_proxy: TcpFaultProxy | None = None
        self.direct_station_transport_override: Any = None
        self.direct_station_local_override = False
        self.runtime_sessions: list[TauriSession] = []
        self.desktop_log_bytes = b""
        self.driver: Any = None
        self.steps: list[dict[str, Any]] = []
        self.assertions: list[dict[str, Any]] = []
        self.station_readback: dict[str, Any] = {}
        self.dom_evidence: dict[str, Any] = {}
        self.journey_evidence: dict[str, Any] = {}
        self.cleanup_evidence: dict[str, Any] = {"status": "not-run"}
        self.screenshots: dict[str, bytes] = {}
        self.workspace_downloads: dict[str, bytes] = {}
        self.owned_workspace_object_refs: set[str] = set()
        self.lifecycle_fixture_ids: list[str] = []
        self.cli_provider_fixture: dict[str, str] | None = None
        self.first_turn_provider_fixture: str | None = None
        self.thread_reading_fixture: Any = None
        self.chat_provider_fixture_ids: list[str] = []
        self.chat_skill_fixture_ids: list[dict[str, str]] = []
        self.chat_mcp_fixture_names: list[str] = []
        self.chat_provider_restore: dict[str, dict[str, Any]] = {}
        self.cli_provider_sample_id = ""
        self.cli_hook_http_process: subprocess.Popen | None = None
        self.cli_hook_http_log: Any = None
        self.cli_hook_http_port = 0
        self.minimum_provider_fixture: OpenAIProviderFixture | None = None
        self.minimum_provider_bridge: RemoteProviderBridge | None = None
        self.minimum_fixture_root: Path | None = None
        self.minimum_harness_state: dict[str, Any] | None = None
        self.minimum_resource_cleanup: dict[str, Any] = {
            "status": "not-run",
        }

    def _configure_actor_identity_root(self, actor_manifest: Mapping[str, Any]) -> None:
        reset = actor_manifest.get("reset")
        require(
            isinstance(reset, Mapping) and isinstance(reset.get("authorized"), bool),
            "Actor manifest requires an explicit reset policy",
        )
        self.fresh_actor_fixture = reset["authorized"]
        require(
            not self.fresh_actor_fixture or reset.get("targetVerified") is True,
            "Fresh Actor identity requires a verified reset target",
        )
        self.actor_identity_root = self.run_root / "actor-identity"
        if self.fresh_actor_fixture:
            return
        provisioned_identity = str(self.client.get("actor_identity_root") or "")
        if provisioned_identity:
            self.actor_identity_root = Path(provisioned_identity)
            require(
                self.actor_identity_root.is_absolute()
                and self.actor_identity_root.is_dir()
                and not self.actor_identity_root.is_symlink()
                and self.actor_identity_root.stat().st_mode & 0o077 == 0,
                "Provisioned device identity directory is unavailable or not private",
            )
        elif self.journey in RETAINED_DEVICE_JOURNEYS:
            fixture_root = Path(os.environ.get("PT_U02_ACTOR_IDENTITY_ROOT", ""))
            require(
                fixture_root.is_absolute()
                and fixture_root.is_dir() and not fixture_root.is_symlink()
                and fixture_root.stat().st_mode & 0o077 == 0,
                "Desktop tool journeys require the private retained device identity directory",
            )
            self.actor_identity_root = fixture_root

    def step(self, name: str, operation: Callable[[], Any]) -> Any:
        started = time.monotonic()
        report_c08_latency_debug(
            "B-C-D",
            "step-started",
            {"journey": self.journey, "step": name},
        )
        entry: dict[str, Any] = {
            "step": name,
            "status": "running",
            "startedAt": now_iso(),
        }
        self.steps.append(entry)
        try:
            result = operation()
            entry.update(
                status="passed",
                completedAt=now_iso(),
                durationMs=int((time.monotonic() - started) * 1000),
            )
            report_c08_latency_debug(
                "B-C-D",
                "step-passed",
                {
                    "journey": self.journey,
                    "step": name,
                    "durationMs": entry["durationMs"],
                },
            )
            return result
        except Exception as error:
            import traceback

            entry.update(
                status="failed",
                completedAt=now_iso(),
                durationMs=int((time.monotonic() - started) * 1000),
                error=str(error) or type(error).__name__,
                errorType=type(error).__name__,
                traceback=traceback.format_exc(),
            )
            report_c08_latency_debug(
                "B-C-D",
                "step-failed",
                {
                    "journey": self.journey,
                    "step": name,
                    "durationMs": entry["durationMs"],
                    "errorType": type(error).__name__,
                },
            )
            raise

    def harness(
        self,
        method: str,
        payload: dict[str, Any] | None = None,
        timeout: float = DEFAULT_TIMEOUT,
    ) -> Any:
        return call_async_harness(
            self.driver,
            method,
            payload,
            namespace="agent",
            script_timeout=timeout,
        )

    def _write_runtime_profile(self) -> None:
        self.run_root.mkdir(parents=True, exist_ok=True)
        self.storage_root.mkdir(parents=True, exist_ok=True)
        values = {
            **self.profile_env,
            "PT_DEV_PROFILE": self.approved_profile,
            "PT_STATION_URL": self.station_transport_url,
            "PT_STATION_HEALTH_URL": (
                f"{self.station_transport_url}/app-meta/version"
            ),
            "PT_DESKTOP_APP_GATEWAY_PORT": str(self.gateway_port),
            "PT_DESKTOP_APP_WEB_PORT": str(self.renderer_port),
            "PEERS_ACTOR_IDENTITY_ROOT": str(self.actor_identity_root),
        }
        self.runtime_profile.write_text(
            "\n".join(f"{key}={value}" for key, value in sorted(values.items()))
            + "\n",
            encoding="utf-8",
        )
        self.runtime_profile.chmod(0o600)

    def start(
        self,
        *,
        require_initial_route: bool = True,
        restore_session: bool | None = None,
    ) -> None:
        if restore_session is None:
            restore_session = not require_initial_route
        # Fixture inputs are local; their actual workspace is staged into the Cell.
        self.run_root.mkdir(parents=True, exist_ok=True)
        cell_id = os.environ.get("PT_ACCEPTANCE_RUNTIME_CELL", "").strip()
        if not cell_id and os.environ.get("PT_ACCEPTANCE_NATIVE_LOCAL") == "1":
            require(sys.platform == "linux", "Local Native development currently requires Linux")
            cell_id = "desktop-linux-native"
        if self.journey.startswith("chat-"):
            require(bool(cell_id), "Native Chat requires an explicit Runtime Cell")
        if cell_id:
            if self.runtime_binding is None:
                self.runtime_binding = resolve_native_desktop_runtime(
                    cell_id,
                    gate_id=self.gate_id,
                    source_commit=self.runtime_manifest["source"]["commit"],
                )
                self.runtime_binding.set_runtime_manifest(self.runtime_manifest)
            # Canonical discovery during launch must use the reviewed
            # manifest origin; the loopback fault-proxy origin is switched in
            # only after the bound session exists, and switched back before
            # any rebind (native restart).
            self._restore_public_station_origin()
            storage_fixtures = (
                (resolve_chat_identity_fixture(self.profile_env, self.actor_ptid),)
                if self.journey.startswith("chat-") and require_initial_route and not self.fresh_actor_fixture
                else ()
            )
            if (
                self.journey in RETAINED_DEVICE_JOURNEYS
                and require_initial_route and not self.fresh_actor_fixture
            ):
                actor_ptids = (self.actor_ptid,) + (
                    (self.secondary_actor["ptid"],) if self.secondary_actor is not None else ()
                )
                storage_fixtures = tuple(
                    resolve_chat_identity_fixture(
                        self.profile_env, actor_ptid, identity_root=self.actor_identity_root,
                    )
                    for actor_ptid in actor_ptids
                )
            self.tauri_driver = self.runtime_binding.create_bound_session(
                self.client["id"],
                NativeLaunchOptions(
                    restore_session=restore_session,
                    storage_fixtures=storage_fixtures,
                ),
            )
            self.runtime_sessions.append(self.tauri_driver)
            self.driver = self.tauri_driver.driver
            self.tauri_driver.wait_for_acceptance_harness()
            if self.proxy is not None:
                self._activate_loopback_station_origin()
            return
        if self.proxy is not None:
            self.proxy.start()
        self._write_runtime_profile()
        environment = {
            **self.profile_env,
            "PT_DEV_PROFILE": self.approved_profile,
            "PT_DEV_PROFILE_FILE": str(self.runtime_profile),
            "PT_DEV_PROFILE_FILE_AUTHORITY": "acceptance-runtime-manifest",
            "PT_ACCEPTANCE_RUNTIME_PROFILE_ROOT": str(self.run_root),
            "PT_DESKTOP_APP_GATEWAY_PORT": str(self.gateway_port),
            "PT_DESKTOP_APP_WEB_PORT": str(self.renderer_port),
            "PT_STATION_MODE": "remote",
            "PT_STATION_URL": self.station_transport_url,
            "PEERS_STATION_URL": self.station_transport_url,
            "PEERS_ACTOR_IDENTITY_ROOT": str(self.actor_identity_root),
            "PT_STATION_HEALTH_URL": (
                f"{self.station_transport_url}/app-meta/version"
            ),
            "PT_DESKTOP_E2E": "true",
        }
        if self.journey in DIRECT_DEVELOPMENT_JOURNEYS:
            launcher = MakeDesktopLauncher(
                worktree=REPO_ROOT,
                port=self.webdriver_port,
                gateway_port=self.gateway_port,
                renderer_port=self.renderer_port,
                profile=str(self.client["profile"]),
                storage_root=str(self.storage_root),
                environment=environment,
                startup_timeout=1500,
            )
        else:
            launcher = LocalTauriLauncher(
                port=self.webdriver_port,
                gateway_port=self.gateway_port,
                profile=self.profile_env.get(
                    "PT_PROFILE",
                    f"{self.approved_profile}-app",
                ),
                storage_root=str(self.storage_root),
                environment=environment,
                log_path=self.desktop_log,
            )
        self.tauri_driver = TauriSession(launcher)
        self.driver = self.tauri_driver.start()
        if self.journey in DIRECT_DEVELOPMENT_JOURNEYS and self.tauri_driver.log_path is not None:
            self.desktop_log = self.tauri_driver.log_path
            def first_turn_boot() -> dict[str, Any] | None:
                state = self.driver.execute_script("""
                  return {
                    mounted: Boolean(document.getElementById('root')?.childNodes.length),
                    diagnostic: document.getElementById('pt-boot-diag')?.textContent || '',
                    origin: location.origin,
                    title: document.title,
                    native: typeof window.__TAURI_INTERNALS__?.invoke === 'function',
                  };
                """)
                if state.get("diagnostic") and not state.get("mounted"):
                    self.dom_evidence["startupFailure"] = state
                    self.screenshots["startup-failure"] = self.driver.get_screenshot_as_png()
                    raise JourneyError(f"Native renderer boot failed: {state['diagnostic']}")
                if state.get("mounted"):
                    require(state.get("origin") == f"http://127.0.0.1:{self.renderer_port}"
                            and state.get("title") == "Peers Touch Desktop" and state.get("native"),
                            "Development journey mounted a different renderer or non-native window")
                    return state
                return None

            self.dom_evidence["startup"] = wait_until(
                first_turn_boot, "actual native React mount", timeout=120,
            )
            self.driver.set_window_size(1440, 900)
        if require_initial_route and self.journey not in DIRECT_DEVELOPMENT_JOURNEYS:
            self.tauri_driver.wait_for_ready()
        self.tauri_driver.wait_for_acceptance_harness()
        require(
            bool(
                self.driver.execute_script(
                    "return Boolean(window.__PT_ACCEPTANCE__?.agent)"
                )
            ),
            "Agent acceptance Harness namespace is unavailable",
        )

    def _restore_public_station_origin(self) -> None:
        if (
            self.chat_station_origin is not None
            and self.chat_station_origin.active
        ):
            self.chat_station_origin.restore()
        self.chat_station_origin = None
        self.client_station_transport_url = self.station_url

    def _activate_loopback_station_origin(self) -> None:
        require(
            self.proxy is not None,
            "loopback Station origin needs a proxy",
        )
        self.proxy.start()
        canonical_origin = self.proxy.url
        self.client_station_transport_url = canonical_origin
        self.chat_station_origin = ChatStationOrigin(
            self.profile_env, self.station_url,
        )
        self.chat_station_origin.activate(canonical_origin)

    def seed_minimum_usable_actor_identity(self) -> dict[str, Any]:
        seeded = seed_native_actor_identity(
            fixture_root=OPERATION_SCENARIO_IDENTITY_FIXTURE,
            target_root=self.actor_identity_root,
            station_url=self.station_url,
            profile=self.approved_profile,
            account=self.email,
            expected_actor_id=self.actor_ptid,
        )
        require(
            isinstance(seeded, Mapping),
            "minimum usable Agent Chat requires the retained trusted actor identity",
        )
        return {
            "actorId": seeded.get("actorId"),
            "profile": seeded.get("profile"),
            "account": seeded.get("account"),
            "reused": True,
        }

    def restart_native_runtime(
        self, *, reconfigure_station: bool = False,
        while_stopped: Callable[[], None] | None = None,
    ) -> dict[str, Any]:
        require(
            self.tauri_driver is not None,
            "native runtime is not started",
        )
        if self.runtime_binding is not None:
            self.tauri_driver.stop(preserve_state=True)
            self.tauri_driver = None
            self.driver = None
            if while_stopped is not None:
                while_stopped()
            # The public Station origin is restored before this relaunch;
            # a session-restore launch would skip station reconfiguration and
            # keep observing the stale loopback binding, so origin-toggling
            # journeys must rebind to produce a fresh generation proof.
            self.start(
                require_initial_route=False,
                restore_session=not reconfigure_station,
            )
            return {"restarted": True, "storageRootPreserved": True}
        self.tauri_driver.stop()
        self.tauri_driver = None
        self.driver = None
        wait_until(
            lambda: all(
                not port_open(port)
                for port in (
                    self.gateway_port,
                    self.renderer_port,
                    self.webdriver_port,
                )
            ),
            "native runtime ports to close",
            timeout=30,
        )
        if while_stopped is not None:
            while_stopped()
        self.start(require_initial_route=False)
        return {
            "restarted": True,
            "storageRootPreserved": self.storage_root.exists(),
        }

    def login(self) -> dict[str, Any]:
        result = self.harness(
            "loginWithPassword",
            {"account": self.email, "password": self.password},
            timeout=60,
        )
        require(
            isinstance(result, dict)
            and result.get("authenticated") is True
            and bool(result.get("actorId")),
            "Agent actor login failed",
        )
        return result

    def switch_topic_isolation_actor(self, *, secondary: bool) -> dict[str, Any]:
        require(
            self.journey in {
                "topic-isolation", "skill-zip-scope", "workspace-order", "browser-screenshot-scope",
            } and self.secondary_actor is not None,
            "Only a declared two-account Journey can switch its manifest actors",
        )
        target = self.secondary_actor if secondary else None
        account_ref = target.get("accountRef", "") if target else f"station-account:{self.email}"
        actor_ptid = target.get("ptid", "") if target else self.actor_ptid
        require(account_ref.startswith("station-account:") and actor_ptid.startswith("ptid:"),
                "Topic isolation account must be owned by the reviewed Station")
        before = self.runtime_snapshot()
        if before.get("actorId") == actor_ptid:
            return {"actorId": actor_ptid, "alreadyAuthenticated": True}
        outgoing = self.actor_ptid if secondary else self.secondary_actor["ptid"]
        require(not before.get("authenticated") or before.get("actorId") == outgoing,
                "Cannot switch an account outside the fixture manifest")
        signed_out = self.harness("logout") if before.get("authenticated") else None
        if signed_out is not None:
            require(signed_out.get("authenticated") is False
                    and signed_out.get("operationCount") == 0
                    and signed_out.get("previousOperationsAborted") is True,
                    "Previous renderer operation was not detached on sign-out")
        signed_in = self.harness("loginWithPassword", {
            "account": account_ref.removeprefix("station-account:"),
            "password": self.password,
        }, timeout=90)
        require(signed_in == {"authenticated": True, "actorId": actor_ptid},
                "Topic isolation signed into a different Station actor")
        return {"actorId": actor_ptid, "signedOut": signed_out}

    def verify_station_transport_health(self) -> dict[str, Any]:
        started = time.monotonic()
        if self.proxy is not None:
            require(
                self.proxy.is_alive,
                "Station fault proxy thread is not alive",
            )
        with urllib.request.urlopen(
            f"{self.station_transport_url}/app-meta/version",
            timeout=10,
        ) as response:
            payload = json.loads(response.read().decode("utf-8"))
        require(
            isinstance(payload, dict)
            and str(payload.get("build_commit") or "").lower()
            not in {"", "unknown"},
            "Station transport does not preserve runtime identity",
        )
        report_c08_latency_debug(
            "B",
            "station-health-passed",
            {
                "journey": self.journey,
                "transportKind": (
                    "fault-proxy" if self.proxy is not None else "direct"
                ),
                "durationMs": int((time.monotonic() - started) * 1000),
                "buildCommitPresent": bool(payload.get("build_commit")),
            },
        )
        result = {
            "transportKind": (
                "fault-proxy" if self.proxy is not None else "direct"
            ),
            "status": response.status,
            "buildCommit": payload.get("build_commit"),
        }
        if self.proxy is not None:
            result["proxyPort"] = self.proxy.port
        return result

    def configure_station(self) -> dict[str, Any]:
        result = self.harness(
            "configureStation",
            {"stationUrl": self.client_station_transport_url},
            timeout=60,
        )
        expected_url = self.client_station_transport_url.rstrip("/")
        require(
            isinstance(result, Mapping)
            and result.get("configured") is True
            and str(result.get("activeUrl") or "").rstrip("/") == expected_url
            and result.get("online") is True
            and result.get("peerIdAvailable") is True,
            f"Agent Station binding did not converge: {result}",
        )
        return dict(result)

    def bind_direct_station_fault_route(self) -> dict[str, Any]:
        local_development = self.runtime_binding is None and self.journey in {
            "queue-edit", "window-close-restore",
        }
        require(
            self.tauri_driver is not None
            and (self.runtime_binding is not None or local_development),
            "Direct Station fault injection requires a bound native client",
        )
        require(
            self.direct_fault_proxy is None
            and self.direct_station_transport_override is None
            and not self.direct_station_local_override,
            "Direct Station fault transport is already bound",
        )
        station_state = self.tauri_driver.invoke_app_result("station_list")
        direct_multiaddr = active_direct_station_multiaddr(station_state)
        proxy = TcpFaultProxy.from_multiaddr(direct_multiaddr)
        proxy.start()
        self.direct_fault_proxy = proxy
        try:
            if local_development:
                # The local development Driver already owns this exact-source
                # process. Rust retains the active verified Direct lease and
                # permits only a loopback dial endpoint in webdriver builds.
                self.tauri_driver.invoke_app_result(
                    "acceptance_station_direct_route_override",
                    {"input": {"dial_multiaddr": proxy.multiaddr}},
                )
                self.direct_station_local_override = True
            else:
                handle = self.runtime_binding.create_transport_override(
                    self.client["id"],
                    "station",
                    proxy.multiaddr,
                )
                self.direct_station_transport_override = handle
                self.runtime_binding.apply_verified_direct_route_override(
                    self.client["id"],
                    "station",
                    handle,
                )
        except Exception:
            proxy.close()
            self.direct_fault_proxy = None
            raise
        self.station_readback["faultTransport"] = {
            "kind": "direct-route",
            "opaqueOverrideApplied": not local_development,
            "localDevelopmentOverrideApplied": local_development,
        }
        return {
            "transportKind": "direct-route-fault-proxy",
            "proxyPort": proxy.port,
        }

    def release_direct_station_fault_route(self) -> dict[str, Any]:
        handle = self.direct_station_transport_override
        proxy = self.direct_fault_proxy
        try:
            if self.direct_station_local_override:
                if self.tauri_driver is not None:
                    self.tauri_driver.invoke_app_result(
                        "acceptance_station_direct_route_override",
                        {"input": {"dial_multiaddr": None}},
                    )
            elif handle is not None:
                require(
                    self.runtime_binding is not None,
                    "Direct Station fault route has no Runtime Binding",
                )
                self.runtime_binding.clear_verified_direct_route_override(
                    self.client["id"],
                    "station",
                    handle,
                )
        finally:
            self.direct_station_transport_override = None
            self.direct_station_local_override = False
            if proxy is not None:
                proxy.close()
            self.direct_fault_proxy = None
        return {
            "transportKind": "direct-route-fault-proxy",
            "released": True,
        }

    def configure_provider(self) -> None:
        if not self.provider_configuration_required and self.journey in {
            "first-turn", "computer-use", "workspace-read", "workspace-diff",
            "workspace-command", "workspace-artifact", "workspace-order",
        }:
            from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession

            if getattr(self, "dashboard", None) is None:
                self.dashboard = ChatDashboardSession(self)
                self.dashboard.start()
            if self.provider_key:
                self.dashboard.prepare_existing_live_provider(
                    self.provider_id, self.provider_key, self.provider_base_url,
                )
            self.dashboard.grant_existing_model(self.provider_id, self.model_id)
            projection = self.harness("reconcileChatSuiteModelProjection")
            model = {"providerId": self.provider_id, "modelId": self.model_id, "enabled": True}
            require(all(model in projection[key] for key in ("authorityModels", "storeModels")),
                    "The actual actor's live model is not selectable")
            return
        configured = self.harness(
            "ensureProvider",
            {
                "providerId": self.provider_id,
                "apiKey": self.provider_key,
                "modelId": self.model_id,
                "baseUrl": self.provider_base_url,
            },
            timeout=60,
        )
        require(
            isinstance(configured, dict) and configured.get("configured") is True,
            "Agent provider setup failed",
        )

    def navigate_and_configure(self, *, secondary_topic_actor: bool = False) -> None:
        if secondary_topic_actor:
            require(self.journey in {
                "topic-isolation", "skill-zip-scope", "workspace-order", "browser-screenshot-scope",
            } and self.secondary_actor is not None,
                    "Second actor navigation requires the Topic isolation fixture")
        expected_actor = self.secondary_actor["ptid"] if secondary_topic_actor else self.actor_ptid
        self.click_primary_navigation("agent", "Agent workspace")
        self.wait_visible_element(
            "[data-pt-agent-composer]",
            "Agent composer after primary navigation",
            timeout=120,
        )
        idle_runtime = self.harness(
            "waitForIdleSessionRuntimes",
            timeout=120,
        )
        require(
            isinstance(idle_runtime, dict)
            and idle_runtime.get("state") == "ready"
            and idle_runtime.get("actorId") == expected_actor,
            f"Agent idle runtime owner did not converge: {idle_runtime}",
        )
        if self.provider_configuration_required:
            self.configure_provider()
        elif self.journey in {"workspace-read", "workspace-diff", "workspace-command", "computer-use"} and self.provider_key:
            # The disposable Actor reset also removes Provider credentials.
            # These live Journeys reuse the original setup owner when supplied.
            self.configure_provider()
        if self.journey in DIRECT_DEVELOPMENT_JOURNEYS:
            return
        # Chat Suites use provider-neutral fixtures without reasoning control.
        # Their original Agent must not retain an unsupported explicit mode.
        # Legacy ownership journeys retain disabled thinking to avoid model
        # deliberation obscuring the serial successor's settlement.
        thinking_mode = "auto" if self.journey.startswith("chat-") else "disabled"
        configured_thinking = self.harness(
            "setAgentThinkingMode",
            {"thinkingMode": thinking_mode},
        )
        require(
            isinstance(configured_thinking, dict)
            and configured_thinking.get("thinkingMode") == thinking_mode,
            "Agent thinking mode setup failed",
        )

    def runtime_snapshot(self) -> dict[str, Any]:
        snapshot = self.harness("getRuntimeSnapshot")
        require(isinstance(snapshot, dict), "runtime snapshot must be an object")
        return snapshot

    def active_snapshot(
        self,
        *,
        minimum_seq: int = 1,
        require_content: bool = False,
    ) -> dict[str, Any] | None:
        snapshot = self.runtime_snapshot()
        operation = snapshot.get("operation")
        if not isinstance(operation, dict):
            return None
        if operation.get("runState") in {"completed", "failed", "cancelled"}:
            raise JourneyError(
                "Agent operation reached a terminal state before the observation point: "
                f"{operation.get('runState')}"
            )
        if (
            operation.get("runState") not in {"streaming", "reconciling"}
            or not operation.get("turnId")
            or not operation.get("conversationId")
            or int(operation.get("lastEventSeq") or 0) < minimum_seq
        ):
            return None
        if require_content:
            assistant = snapshot.get("assistant")
            if (
                not isinstance(assistant, dict)
                or not str(assistant.get("content") or "")
            ):
                return None
        return snapshot

    def completed_snapshot(self, conversation_id: str) -> dict[str, Any] | None:
        snapshot = self.runtime_snapshot()
        operation = snapshot.get("operation")
        assistant = snapshot.get("assistant")
        if not isinstance(operation, dict) or not isinstance(assistant, dict):
            return None
        if operation.get("runState") in {"failed", "cancelled"}:
            raise JourneyError(
                "Agent operation reached an unexpected terminal state: "
                f"{operation.get('runState')}"
            )
        if (
            operation.get("conversationId") != conversation_id
            or operation.get("runState") != "completed"
            or assistant.get("loading") is True
            or assistant.get("error")
            or not str(assistant.get("content") or "")
        ):
            return None
        return snapshot

    def send_long_turn(self, label: str) -> None:
        prompt = (
            f"{label}. Count from 1 through 20, one number per line, "
            "with no other text."
        )
        sent = self.harness("sendMessage", {"content": prompt}, timeout=30)
        require(isinstance(sent, dict) and sent.get("sent") is True, "send failed")

    def dom_state(self, selector: str) -> dict[str, Any]:
        state = self.driver.execute_script(
            """
            const selector = arguments[0];
            const matches = Array.from(document.querySelectorAll(selector));
            const isViewportVisible = (element) => {
              const style = getComputedStyle(element);
              const rect = element.getBoundingClientRect();
              return element.getClientRects().length > 0
                && style.display !== 'none'
                && style.visibility !== 'hidden'
                && Number(style.opacity) > 0
                && rect.width > 0
                && rect.height > 0
                && rect.right > 0
                && rect.bottom > 0
                && rect.left < window.innerWidth
                && rect.top < window.innerHeight;
            };
            return {
              count: matches.length,
              visible: matches.some(isViewportVisible),
              values: matches.map((element) => ({
                status: element.getAttribute('data-pt-agent-operation-status')
                  || element.getAttribute('data-pt-agent-background-operation-status')
                  || '',
                title: element.getAttribute('title') || '',
                text: (element.textContent || '').trim(),
              })),
            };
            """,
            selector,
        )
        require(isinstance(state, dict), f"selector {selector} returned invalid DOM state")
        return state

    def assert_visible(self, selector: str, expected: bool) -> dict[str, Any]:
        state = self.dom_state(selector)
        require(
            bool(state.get("visible")) is expected,
            f"selector {selector} visible={state.get('visible')}, expected={expected}",
        )
        return state

    def lifecycle_selector(self, name: str, **values: str) -> str:
        template = CORE_LIFECYCLE_SELECTORS[name]
        return template.format(**values)

    def visible_element_state(
        self,
        selector: str,
        attributes: tuple[str, ...] = (),
    ) -> dict[str, Any] | None:
        state = self.driver.execute_script(
            """
            const [selector, attributes] = arguments;
            const isViewportVisible = (element) => {
              const style = getComputedStyle(element);
              const rect = element.getBoundingClientRect();
              return element.getClientRects().length > 0
                && style.display !== 'none'
                && style.visibility !== 'hidden'
                && Number(style.opacity) > 0
                && rect.width > 0
                && rect.height > 0
                && rect.right > 0
                && rect.bottom > 0
                && rect.left < window.innerWidth
                && rect.top < window.innerHeight;
            };
            const element = Array.from(document.querySelectorAll(selector))
              .find(isViewportVisible);
            if (!element) return null;
            return {
              selector,
              text: (element.textContent || '').trim(),
              attributes: Object.fromEntries(
                attributes.map((name) => [name, element.getAttribute(name)]),
              ),
            };
            """,
            selector,
            list(attributes),
        )
        require(
            state is None or isinstance(state, dict),
            f"selector {selector} returned invalid element state",
        )
        return state

    def wait_visible_element(
        self,
        selector: str,
        description: str,
        *,
        attributes: tuple[str, ...] = (),
        timeout: float = DEFAULT_TIMEOUT,
    ) -> dict[str, Any]:
        return wait_until(
            lambda: self.visible_element_state(selector, attributes),
            description,
            timeout,
        )

    def _visible_web_element(
        self,
        selector: str,
        *,
        text: str | None = None,
        allow_scroll: bool = False,
    ) -> tuple[Any, dict[str, Any]] | None:
        for element in self.driver.find_elements("css selector", selector):
            state = self.driver.execute_script(
                """
                const element = arguments[0];
                const style = getComputedStyle(element);
                const rect = element.getBoundingClientRect();
                return {
                  visible: element.getClientRects().length > 0
                    && style.display !== 'none'
                    && style.visibility !== 'hidden'
                    && Number(style.opacity) > 0
                    && rect.width > 0
                    && rect.height > 0
                    && (arguments[1] || (rect.right > 0
                    && rect.bottom > 0
                    && rect.left < window.innerWidth
                    && rect.top < window.innerHeight)),
                  text: (element.textContent || '').trim(),
                };
                """,
                element,
                allow_scroll,
            )
            if (
                isinstance(state, dict)
                and state.get("visible") is True
                and (text is None or state.get("text") == text)
            ):
                return element, state
        return None

    def click_visible(
        self,
        selector: str,
        description: str,
        *,
        text: str | None = None,
        pointer_sequence: bool = False,
    ) -> dict[str, Any]:
        def click_once() -> dict[str, Any] | None:
            # Element Click owns scrolling and hit qualification in the driver.
            # The explicit pointer-event path has no such scrolling contract.
            resolved = self._visible_web_element(
                selector, text=text, allow_scroll=not pointer_sequence,
            )
            if resolved is None:
                return None
            element, state = resolved
            if pointer_sequence:
                self.driver.execute_script(
                    """
                    const element = arguments[0];
                    const rect = element.getBoundingClientRect();
                    const init = {
                      bubbles: true,
                      cancelable: true,
                      clientX: rect.left + rect.width / 2,
                      clientY: rect.top + rect.height / 2,
                      pointerId: 1,
                      pointerType: 'mouse',
                      button: 0,
                      buttons: 1,
                      view: window,
                    };
                    element.dispatchEvent(new PointerEvent('pointerdown', init));
                    element.dispatchEvent(new MouseEvent('mousedown', init));
                    element.dispatchEvent(new PointerEvent('pointerup', {
                      ...init,
                      buttons: 0,
                    }));
                    element.dispatchEvent(new MouseEvent('mouseup', {
                      ...init,
                      buttons: 0,
                    }));
                    element.dispatchEvent(new MouseEvent('click', {
                      ...init,
                      buttons: 0,
                    }));
                    """,
                    element,
                )
            else:
                element.click()
            return {
                "selector": selector,
                "text": str(state.get("text") or ""),
            }

        return wait_until(click_once, description)

    def click_primary_navigation(
        self,
        page_id: str,
        description: str,
    ) -> dict[str, Any]:
        selector = f'[data-pt-primary-nav="{page_id}"] button'
        # The first-level Agent rail anchor was replaced by the Peer surface.
        # Older refs still expose Agent; use it when present, otherwise enter
        # the same personal-assistant workbench through Peer.
        if page_id == "agent" and self.visible_element_state(selector) is None:
            selector = '[data-pt-primary-nav="peer"] button'
        return self.click_visible(selector, description)

    def set_input_value(
        self,
        selector: str,
        value: str,
        description: str,
    ) -> dict[str, Any]:
        def edit_visible_input() -> dict[str, Any] | None:
            result = self.driver.execute_script(
                """
                const [selector, value] = arguments;
                const isRendered = (element) => {
                  const style = getComputedStyle(element);
                  const rect = element.getBoundingClientRect();
                  return element.getClientRects().length > 0
                    && style.display !== 'none'
                    && style.visibility !== 'hidden'
                    && Number(style.opacity) > 0
                    && rect.width > 0
                    && rect.height > 0;
                };
                const isViewportVisible = (element) => {
                  const rect = element.getBoundingClientRect();
                  return rect.right > 0
                    && rect.bottom > 0
                    && rect.left < window.innerWidth
                    && rect.top < window.innerHeight;
                };
                const input = Array.from(document.querySelectorAll(selector))
                  .find(isRendered);
                if (!(input instanceof HTMLInputElement)
                  && !(input instanceof HTMLTextAreaElement)) return null;
                if (!isViewportVisible(input)) {
                  input.scrollIntoView({ block: 'center', inline: 'nearest' });
                  return null;
                }
                const prototype = input instanceof HTMLTextAreaElement
                  ? HTMLTextAreaElement.prototype
                  : HTMLInputElement.prototype;
                const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
                if (!setter) return null;
                input.focus();
                setter.call(input, value);
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                const acceptedValue = input.value;
                input.blur();
                return { selector, value: acceptedValue };
                """,
                selector,
                value,
            )
            return (
                result
                if isinstance(result, dict) and result.get("value") == value
                else None
            )

        return wait_until(
            edit_visible_input,
            f"{description} to accept edited value",
        )

    def press_native_key(
        self,
        key: NativeKey,
        *,
        selector: str | None = None,
        modifiers: tuple[NativeModifier, ...] = (),
    ) -> None:
        require(
            self.runtime_binding is not None and self.tauri_driver is not None,
            "Native key input requires a bound Desktop runtime",
        )
        process_id = self.tauri_driver.process_id
        require(process_id is not None, "Native Desktop process identity is unavailable")
        if selector is not None:
            from selenium.webdriver.common.by import By

            adapter = self.runtime_binding.native_adapter

            def key_target() -> dict[str, Any] | None:
                # Find Element registers a WebDriver reference. A raw DOM node
                # returned by Execute Script is null in the embedded driver.
                for candidate in self.driver.find_elements(By.CSS_SELECTOR, selector):
                    geometry = self.driver.execute_script(
                        """
                        const candidate = arguments[0];
                        if (!candidate?.isConnected || candidate.disabled) return null;
                        const style = getComputedStyle(candidate);
                        const initial = candidate.getBoundingClientRect();
                        if (!candidate.getClientRects().length
                            || style.display === 'none'
                            || style.visibility === 'hidden'
                            || Number(style.opacity) <= 0
                            || initial.width <= 0 || initial.height <= 0) return null;
                        candidate.scrollIntoView({
                          block: 'center',
                          inline: 'nearest',
                        });
                        const rect = candidate.getBoundingClientRect();
                        return {
                          x: rect.left + rect.width / 2,
                          y: rect.top + Math.min(rect.height / 2, 24),
                          viewportWidth: window.innerWidth,
                          viewportHeight: window.innerHeight,
                          devicePixelRatio: window.devicePixelRatio || 1,
                        };
                        """,
                        candidate,
                    )
                    if isinstance(geometry, dict):
                        return {"element": candidate, **geometry}
                return None

            target = wait_until(
                key_target,
                f"Native key target {selector} geometry",
            )
            origin = adapter.content_origin(process_id)
            if origin is None:
                window = self.driver.get_window_rect()
                # W3C window rect and WebView inner dimensions are logical
                # coordinates. DPR describes backing pixels, not a second
                # conversion of the AppKit/CoreGraphics input point.
                window_left = float(window["x"])
                window_top = float(window["y"])
                window_width = float(window["width"])
                window_height = float(window["height"])
                origin = (
                    window_left
                    + max(
                        0.0,
                        (
                            window_width
                            - float(target["viewportWidth"])
                        ) / 2,
                    ),
                    window_top
                    + max(
                        0.0,
                        window_height - float(target["viewportHeight"]),
                    ),
                )
            point = (
                float(origin[0]) + float(target["x"]),
                float(origin[1]) + float(target["y"]),
            )
            window_stack = adapter.window_stack_at_point(point)
            require(
                not window_stack.error
                and window_stack.point_owned_by(process_id),
                f"Native key target {selector} is not owned by the Desktop actor",
            )
            # Focus is not activation: clicking here would toggle a button
            # before Enter/Space activates it a second time.
            focused = self.driver.execute_script(
                """
                const candidate = arguments[0];
                if (!candidate?.isConnected || candidate.disabled) return false;
                candidate.focus({ preventScroll: true });
                return document.activeElement === candidate;
                """,
                target["element"],
            )
            require(focused is True, f"Native key target {selector} did not receive focus")
            adapter.post_key(
                key,
                modifiers=modifiers,
                private_source=True,
            )
            return
        self.runtime_binding.native_adapter.post_key_to_process(
            process_id,
            key,
            modifiers=modifiers,
            private_source=True,
        )

    def replace_native_input(self, selector: str, text: str) -> dict[str, Any]:
        """Paste through the isolated OS clipboard into the actual focused field."""
        require(self.runtime_binding is not None, "Native input needs the bound Desktop")
        adapter = self.runtime_binding.native_adapter
        adapter.require_exclusive_input("paste into the native Desktop field")
        self.click_visible(selector, "focus the native input")
        previous = adapter.read_clipboard()
        primary_error: BaseException | None = None
        try:
            self.press_native_key(NativeKey.A, modifiers=(NativeModifier.PRIMARY,))
            if text:
                # Replace the selected range in one edit. A separate deletion
                # lets controlled numeric fields insert their empty-value
                # fallback before the paste, changing the requested input.
                adapter.write_clipboard(text.encode("utf-8"))
                self.press_native_key(NativeKey.V, modifiers=(NativeModifier.PRIMARY,))
            else:
                self.press_native_key(NativeKey.DELETE)

            def entered() -> dict[str, Any] | None:
                value = self.driver.execute_script("""
                  const field = document.querySelector(arguments[0]);
                  return field && document.activeElement === field
                    && field.value === arguments[1] ? {value: field.value, focused: true} : null;
                """, selector, text)
                return value

            return wait_until(entered, "native field contains the pasted input", timeout=10)
        except BaseException as error:
            primary_error = error
            raise
        finally:
            try:
                adapter.write_clipboard(previous)
            except BaseException as cleanup_error:
                if primary_error is None:
                    raise
                raise BaseExceptionGroup(
                    "Native input failed and original clipboard restoration failed",
                    [primary_error, cleanup_error],
                ) from primary_error

    def click_agent_action(self, agent_id: str, action: str) -> None:
        self.filter_agent_rail(agent_id)
        self.click_visible(
            self.lifecycle_selector("menu", agent_id=agent_id),
            f"Agent {agent_id} action menu",
        )
        action_selector = self.lifecycle_selector(
            "menu_action",
            action=action,
            agent_id=agent_id,
        )
        self.wait_visible_element(
            action_selector,
            f"Agent {agent_id} {action} menu item",
        )
        self.click_visible(
            action_selector,
            f"Agent {agent_id} {action} action",
        )

    def filter_agent_rail(self, agent_id: str) -> None:
        row_selector = self.lifecycle_selector("row", agent_id=agent_id)
        if self.visible_element_state(row_selector) is not None:
            return
        labels = json.loads(
            (REPO_ROOT / "packages/locales/en/agent.json").read_text()
        )
        agent = self.station_agent(agent_id)
        query = str(agent.get("name") or "").strip()
        require(bool(query), f"Agent {agent_id} has no searchable Station name")
        expanded_selector = '[data-pt-agent-rail="expanded"]'
        collapsed_toggle_selector = (
            '[data-pt-agent-rail="collapsed"] '
            '[data-pt-panel-toggle-dock="left"] button'
        )

        def ensure_expanded() -> dict[str, Any] | None:
            expanded = self.visible_element_state(expanded_selector)
            if expanded is not None:
                return expanded
            collapsed_toggle = self._visible_web_element(
                collapsed_toggle_selector,
            )
            if collapsed_toggle is not None:
                collapsed_toggle[0].click()
            return None

        wait_until(ensure_expanded, "expanded Agent rail")
        self.set_input_value(
            (
                f'{expanded_selector} '
                f'input[placeholder="{labels["agent.sidebar.searchAgents"]}"]'
            ),
            query,
            f"Agent {agent_id} rail search",
        )
        self.wait_visible_element(row_selector, f"Agent {agent_id} filtered row")

    def select_agent_chat(self, agent_id: str) -> dict[str, Any]:
        self.filter_agent_rail(agent_id)
        self.click_visible(
            self.lifecycle_selector("row", agent_id=agent_id),
            f"Agent {agent_id} list row",
        )
        profile = self.visible_element_state(
            self.lifecycle_selector("profile", agent_id=agent_id),
        )
        if profile is not None:
            self.click_visible(
                self.lifecycle_selector("profile_back"),
                "Agent profile back control",
            )
        return self.wait_visible_element(
            self.lifecycle_selector("composer"),
            f"Agent {agent_id} composer",
        )

    def lifecycle_station_state(
        self,
        *,
        expected_agent_id: str,
        expected_name: str | None = None,
        expected_title: str | None = None,
        expected_default: bool | None = None,
    ) -> dict[str, Any]:
        state = self.harness("getCoreLifecycleAgentState", timeout=60)
        require(isinstance(state, Mapping), "Agent Station readback is invalid")
        agent = state.get("agent")
        conversations = state.get("conversations")
        require(isinstance(agent, Mapping), "Agent Station readback has no agent")
        require(
            str(agent.get("id") or "") == expected_agent_id,
            "Agent Station readback selected a different Agent",
        )
        if expected_name is not None:
            require(
                str(agent.get("name") or "") == expected_name,
                "Agent Station readback did not persist the expected name",
            )
        if expected_title is not None:
            require(
                str(agent.get("title") or "") == expected_title,
                "Agent Station readback did not persist the expected title",
            )
        if expected_default is not None:
            require(
                agent.get("isDefault") is expected_default,
                "Agent Station readback did not persist the expected default",
            )
        require(
            isinstance(conversations, list),
            "Agent Station conversation readback is invalid",
        )
        return dict(state)

    def invoke_readback_command(
        self,
        command: str,
        payload: dict[str, Any] | None = None,
        *,
        expect_error: bool = False,
    ) -> dict[str, Any]:
        result = self.driver.execute_async_script(
            """
            const [command, payload, done] = arguments;
            const invoke = window.__TAURI_INTERNALS__?.invoke;
            if (typeof invoke !== 'function') {
              done({ transportOk: false, error: 'Tauri invoke unavailable' });
              return;
            }
            Promise.resolve(invoke(
              command,
              payload === null ? undefined : { input: payload },
            ))
              .then((value) => done({ transportOk: true, value }))
              .catch((error) => done({
                transportOk: false,
                error: String(error?.message || error),
              }));
            """,
            command,
            payload,
        )
        require(
            isinstance(result, Mapping),
            f"{command} returned an invalid native readback envelope",
        )
        if result.get("transportOk") is not True:
            require(
                expect_error,
                f"{command} native readback failed: {result.get('error')}",
            )
            return {"rejected": True, "error": str(result.get("error") or "")}
        value = result.get("value")
        require(
            isinstance(value, Mapping),
            f"{command} returned an invalid command result",
        )
        if value.get("ok") is not True:
            rejection = json.dumps(
                dict(value),
                sort_keys=True,
                default=str,
            )
            require(
                expect_error,
                f"{command} Station readback was rejected: {rejection}",
            )
            return {"rejected": True, "error": value.get("error")}
        require(not expect_error, f"{command} unexpectedly succeeded")
        data = value.get("data")
        if isinstance(data, Mapping) and isinstance(data.get("status"), str):
            try:
                parsed = json.loads(data["status"])
            except json.JSONDecodeError as error:
                raise JourneyError(
                    f"{command} returned malformed Station readback"
                ) from error
            require(
                isinstance(parsed, dict),
                f"{command} Station readback must be an object",
            )
            return parsed
        require(
            isinstance(data, dict),
            f"{command} Station readback data must be an object",
        )
        return data

    def station_agent_roster(self) -> dict[str, Any]:
        roster = self.invoke_readback_command("agents_list")
        agents = roster.get("agents")
        require(isinstance(agents, list), "Station Agent roster is invalid")
        return roster

    def station_agent(self, agent_id: str) -> dict[str, Any]:
        agent = self.invoke_readback_command("agents_get", {"id": agent_id})
        require(
            str(agent.get("id") or "") == agent_id,
            "Station returned a different Agent",
        )
        return agent

    def station_agent_absent(self, agent_id: str) -> dict[str, Any] | None:
        roster = self.station_agent_roster()
        return (
            roster
            if all(
                not isinstance(agent, Mapping)
                or str(agent.get("id") or "") != agent_id
                for agent in roster["agents"]
            )
            else None
        )

    def selected_profile(self) -> dict[str, str] | None:
        state = self.visible_element_state(
            self.lifecycle_selector("profile_any"),
            ("data-pt-agent-profile",),
        )
        if state is None:
            return None
        attributes = state.get("attributes")
        if not isinstance(attributes, Mapping):
            return None
        agent_id = str(attributes.get("data-pt-agent-profile") or "")
        return {"agentId": agent_id} if agent_id else None

    def delete_lifecycle_agent(self, agent_id: str) -> None:
        self.click_agent_action(agent_id, "delete")
        confirm_selector = self.lifecycle_selector(
            "confirm_delete",
            agent_id=agent_id,
        )
        self.wait_visible_element(
            confirm_selector,
            f"Agent {agent_id} delete confirmation",
        )
        self.wait_visible_element(
            confirm_selector + ":not([disabled])",
            f"Agent {agent_id} reviewed deletion impact ready",
        )
        self.click_visible(
            confirm_selector,
            f"Agent {agent_id} delete confirmation",
        )
        wait_until(
            lambda: self.visible_element_state(confirm_selector) is None,
            f"Agent {agent_id} delete confirmation closure",
        )
        wait_until(
            lambda: self.station_agent_absent(agent_id),
            f"Agent {agent_id} Station roster removal",
        )
        row_selector = self.lifecycle_selector("row", agent_id=agent_id)
        wait_until(
            lambda: self.visible_element_state(row_selector) is None,
            f"Agent {agent_id} native roster removal",
        )
        if agent_id in self.lifecycle_fixture_ids:
            self.lifecycle_fixture_ids.remove(agent_id)

    def run_core_lifecycle(self) -> None:
        self.step("login", self.login)
        self.step("navigate_and_configure", self.navigate_and_configure)
        baseline = self.step(
            "station_baseline_readback",
            lambda: self.harness("getCoreLifecycleAgentState", timeout=60),
        )
        require(isinstance(baseline, Mapping), "baseline Agent state is invalid")
        baseline_agent = baseline.get("agent")
        require(isinstance(baseline_agent, Mapping), "baseline Agent is missing")
        baseline_id = str(baseline_agent.get("id") or "")
        baseline_name = str(baseline_agent.get("name") or "")
        require(bool(baseline_id and baseline_name), "baseline Agent identity is invalid")
        baseline_conversations = baseline.get("conversations")
        require(
            isinstance(baseline_conversations, list),
            "baseline Station conversations are missing",
        )
        baseline_roster = self.step(
            "station_baseline_roster",
            self.station_agent_roster,
        )
        baseline_roster_count = len(baseline_roster["agents"])
        self.step(
            "create_agent_native_ui",
            lambda: self.click_visible(
                self.lifecycle_selector("create"),
                "Agent create control",
            ),
        )
        created_profile = self.step(
            "created_profile_visible",
            lambda: wait_until(
                lambda: (
                    profile
                    if (
                        (profile := self.selected_profile()) is not None
                        and profile["agentId"] != baseline_id
                    )
                    else None
                ),
                "new Agent profile",
            ),
        )
        created_id = created_profile["agentId"]
        self.lifecycle_fixture_ids.append(created_id)
        created_station = self.step(
            "created_agent_station_readback",
            lambda: self.lifecycle_station_state(
                expected_agent_id=created_id,
            ),
        )
        created_agent = created_station["agent"]
        created_name = str(created_agent.get("name") or "")
        require(bool(created_name), "created Agent has no Station-owned name")
        created_authority = self.step(
            "created_agent_station_authority",
            lambda: self.station_agent(created_id),
        )
        created_roster = self.step(
            "created_agent_station_list",
            self.station_agent_roster,
        )
        require(
            len(created_roster["agents"]) == baseline_roster_count + 1,
            "one create action must persist exactly one Agent",
        )
        require(
            sum(
                1
                for agent in created_roster["agents"]
                if isinstance(agent, Mapping) and agent.get("id") == created_id
            )
            == 1,
            "Station Agent roster does not contain exactly one created Agent",
        )

        self.step(
            "return_to_agent_chat",
            lambda: self.click_visible(
                self.lifecycle_selector("profile_back"),
                "Agent profile back control",
            ),
        )
        created_row = self.step(
            "created_agent_listed",
            lambda: self.wait_visible_element(
                self.lifecycle_selector("row", agent_id=created_id),
                "created Agent list row",
                attributes=("data-pt-agent-id",),
            ),
        )
        self.step(
            "select_baseline_agent",
            lambda: self.select_agent_chat(baseline_id),
        )
        self.step(
            "baseline_station_selection_readback",
            lambda: self.lifecycle_station_state(
                expected_agent_id=baseline_id,
                expected_name=baseline_name,
            ),
        )
        self.step(
            "select_created_agent",
            lambda: self.select_agent_chat(created_id),
        )

        self.step(
            "open_created_agent_profile",
            lambda: self.click_agent_action(created_id, "edit"),
        )
        self.step(
            "created_profile_reopened",
            lambda: self.wait_visible_element(
                self.lifecycle_selector("profile", agent_id=created_id),
                "created Agent profile",
            ),
        )
        edited_title = f"{created_name}-edited"
        self.step(
            "edit_agent_name_native_ui",
            lambda: self.set_input_value(
                self.lifecycle_selector("profile_title", agent_id=created_id),
                edited_title,
                "Agent profile title",
            ),
        )
        self.step(
            "agent_profile_saved",
            lambda: self.wait_visible_element(
                self.lifecycle_selector("profile_saved", agent_id=created_id),
                "saved Agent profile state",
            ),
        )
        edited_station = self.step(
            "edited_agent_station_readback",
            lambda: self.lifecycle_station_state(
                expected_agent_id=created_id,
                expected_name=created_name,
                expected_title=edited_title,
            ),
        )
        require(
            int(edited_station["agent"].get("version") or 0)
            > int(created_agent.get("version") or 0),
            "Agent Station version did not advance after edit",
        )
        edited_authority = self.step(
            "edited_agent_station_authority",
            lambda: self.station_agent(created_id),
        )
        require(
            edited_authority.get("title") == edited_title
            and int(edited_authority.get("version") or 0)
            > int(created_authority.get("version") or 0),
            "Station Agent authority did not persist the profile edit",
        )
        self.step(
            "return_after_agent_edit",
            lambda: self.click_visible(
                self.lifecycle_selector("profile_back"),
                "Agent profile back control",
            ),
        )

        legacy_actions_absent = self.step(
            "legacy_duplicate_default_cut_absent",
            lambda: {
                "clone": self.visible_element_state(
                    self.lifecycle_selector(
                        "menu_action", action="clone", agent_id=created_id,
                    )
                ),
                "default": self.visible_element_state(
                    self.lifecycle_selector(
                        "menu_action", action="default", agent_id=created_id,
                    )
                ),
            },
        )
        require(
            legacy_actions_absent["clone"] is None
            and legacy_actions_absent["default"] is None,
            "obsolete Duplicate or Set default action remains visible",
        )
        self.step(
            "create_second_agent_native_ui",
            lambda: self.click_visible(
                self.lifecycle_selector("create"),
                "Agent create control",
            ),
        )
        second_profile = self.step(
            "second_created_profile_visible",
            lambda: wait_until(
                lambda: (
                    profile
                    if (
                        (profile := self.selected_profile()) is not None
                        and profile["agentId"] not in {baseline_id, created_id}
                    )
                    else None
                ),
                "second new Agent profile",
            ),
        )
        second_id = str(second_profile["agentId"])
        self.lifecycle_fixture_ids.append(second_id)
        second_authority = self.step(
            "second_created_agent_station_authority",
            lambda: self.station_agent(second_id),
        )
        second_name = str(second_authority.get("name") or "")
        require(
            bool(second_name) and second_name != created_name,
            "second Create did not persist a distinct Agent identity",
        )
        second_station = self.step(
            "second_created_agent_station_readback",
            lambda: self.lifecycle_station_state(
                expected_agent_id=second_id,
                expected_name=second_name,
            ),
        )
        second_conversation_count = len(second_station["conversations"])
        self.step(
            "return_after_second_create",
            lambda: self.click_visible(
                self.lifecycle_selector("profile_back"),
                "Agent profile back control",
            ),
        )
        second_row = self.step(
            "second_created_agent_listed",
            lambda: self.wait_visible_element(
                self.lifecycle_selector("row", agent_id=second_id),
                "second created Agent list row",
                attributes=("data-pt-agent-id",),
            ),
        )
        self.step(
            "select_second_created_agent",
            lambda: self.select_agent_chat(second_id),
        )

        before_session = self.runtime_snapshot()
        self.step(
            "start_session_native_ui",
            lambda: self.click_visible(
                self.lifecycle_selector("session_start"),
                "new Agent session control",
            ),
        )
        started_session = self.step(
            "new_session_visible",
            lambda: wait_until(
                lambda: (
                    snapshot
                    if (
                        (snapshot := self.runtime_snapshot()).get(
                            "currentSessionKey"
                        )
                        != before_session.get("currentSessionKey")
                        and snapshot.get("messageCount") == 0
                        and self.dom_state(
                            self.lifecycle_selector("composer")
                        ).get("visible")
                    )
                    else None
                ),
                "fresh Agent session",
            ),
        )
        session_station = self.step(
            "session_start_station_readback",
            lambda: self.lifecycle_station_state(
                expected_agent_id=second_id,
                expected_name=second_name,
            ),
        )
        session_conversations = session_station["conversations"]
        require(
            len(session_conversations) == second_conversation_count,
            "empty session start persisted a phantom Station conversation",
        )

        require(
            self.runtime_binding is not None,
            "topic recovery requires a Native Runtime Binding",
        )
        self.step(
            "topic_load_fault_route_bound",
            self.bind_direct_station_fault_route,
        )
        proxy = self.direct_fault_proxy
        require(
            proxy is not None
            and self.direct_station_transport_override is not None,
            "topic recovery requires a bound Direct Station fault route",
        )
        proxy.cut()
        try:
            def station_transport_rejected() -> dict[str, Any] | None:
                try:
                    self.harness("getCoreLifecycleAgentState", timeout=10)
                except Exception as error:  # noqa: BLE001 - fault acknowledgement.
                    return {
                        "rejected": True,
                        "errorType": type(error).__name__,
                    }
                return None

            self.step(
                "topic_load_fault_acknowledged",
                lambda: wait_until(
                    station_transport_rejected,
                    "Station transport rejection after topic fault",
                    timeout=30,
                ),
            )
            topic_failure = self.step(
                "topic_load_failure_visible",
                lambda: self.harness(
                    "prepareAgentTopicLoadFailure",
                    {"agentId": second_id},
                    timeout=60,
                ),
            )
        finally:
            proxy.restore()
            self.runtime_binding.apply_verified_direct_route_override(
                self.client["id"],
                "station",
                self.direct_station_transport_override,
            )
        require(
            topic_failure.get("rejected") is True
            and topic_failure.get("errorVisible") is True
            and topic_failure.get("beforeKeys") == topic_failure.get("afterKeys")
            and topic_failure.get("draftCountBefore")
            == topic_failure.get("draftCountAfter"),
            "topic load failure replaced accepted state or hid recovery",
        )
        self.step(
            "retry_topic_load_native_ui",
            lambda: self.click_visible(
                self.lifecycle_selector("topic_retry"),
                "topic load retry",
            ),
        )
        recovered_topics = self.step(
            "topic_load_recovered",
            lambda: wait_until(
                lambda: (
                    state
                    if (
                        isinstance(
                            (
                                state := self.harness(
                                    "getAgentTopicLoadState",
                                    {"agentId": second_id},
                                    timeout=30,
                                )
                            ),
                            Mapping,
                        )
                        and state.get("loading") is False
                        and state.get("errorVisible") is False
                    )
                    else None
                ),
                "Agent topic load recovery",
                90,
            ),
        )
        self.step(
            "topic_load_fault_route_released",
            self.release_direct_station_fault_route,
        )

        self.step(
            "create_third_agent_native_ui",
            lambda: self.click_visible(
                self.lifecycle_selector("create"),
                "Agent create control",
            ),
        )
        third_profile = self.step(
            "third_created_profile_visible",
            lambda: wait_until(
                lambda: (
                    profile
                    if (
                        (profile := self.selected_profile()) is not None
                        and profile["agentId"]
                        not in {baseline_id, created_id, second_id}
                    )
                    else None
                ),
                "third new Agent profile",
            ),
        )
        third_id = str(third_profile["agentId"])
        self.lifecycle_fixture_ids.append(third_id)
        third_authority = self.step(
            "third_created_agent_station_authority",
            lambda: self.station_agent(third_id),
        )
        third_name = str(third_authority.get("name") or "")
        require(
            bool(third_name)
            and len({created_name, second_name, third_name}) == 3,
            "repeated Create did not persist a third unique Agent",
        )
        self.step(
            "return_after_third_create",
            lambda: self.click_visible(
                self.lifecycle_selector("profile_back"),
                "Agent profile back control",
            ),
        )
        third_row = self.step(
            "third_created_agent_listed",
            lambda: self.wait_visible_element(
                self.lifecycle_selector("row", agent_id=third_id),
                "third created Agent list row",
                attributes=("data-pt-agent-id",),
            ),
        )

        self.step(
            "delete_third_created_agent_native_ui",
            lambda: self.delete_lifecycle_agent(third_id),
        )
        self.step(
            "delete_second_created_agent_native_ui",
            lambda: self.delete_lifecycle_agent(second_id),
        )
        deleted_second = self.assert_visible(
            self.lifecycle_selector("row", agent_id=second_id),
            False,
        )
        self.step(
            "delete_created_agent_native_ui",
            lambda: self.delete_lifecycle_agent(created_id),
        )
        deleted_created = self.assert_visible(
            self.lifecycle_selector("row", agent_id=created_id),
            False,
        )
        restored_station = self.step(
            "post_delete_station_readback",
            lambda: self.lifecycle_station_state(
                expected_agent_id=baseline_id,
                expected_name=baseline_name,
            ),
        )
        post_delete_roster = self.step(
            "post_delete_station_roster",
            self.station_agent_roster,
        )
        post_delete_ids = {
            str(agent.get("id") or "")
            for agent in post_delete_roster["agents"]
            if isinstance(agent, Mapping)
        }
        require(
            created_id not in post_delete_ids
            and second_id not in post_delete_ids
            and third_id not in post_delete_ids,
            "deleted Agents remain in the Station Agent roster",
        )
        deleted_created_readback = self.step(
            "deleted_agent_station_rejection",
            lambda: self.invoke_readback_command(
                "agents_get",
                {"id": created_id},
                expect_error=True,
            ),
        )
        selected_authority = self.step(
            "post_delete_selected_agent_readback",
            lambda: self.invoke_readback_command("agents_get_selected"),
        )
        require(
            selected_authority.get("selectedAgent") == baseline_name,
            "Station selected Agent was not restored after cleanup",
        )

        self.dom_evidence["coreLifecycle"] = {
            "createdRow": created_row,
            "secondCreatedRow": second_row,
            "thirdCreatedRow": third_row,
            "legacyActionsAbsent": legacy_actions_absent,
            "deletedSecond": deleted_second,
            "deletedCreated": deleted_created,
            "session": {
                "before": before_session.get("currentSessionKey"),
                "after": started_session.get("currentSessionKey"),
                "messageCount": started_session.get("messageCount"),
            },
            "topicRecovery": {
                "failure": dict(topic_failure),
                "recovered": dict(recovered_topics),
            },
        }
        self.station_readback["coreLifecycle"] = {
            "baseline": baseline,
            "baselineRoster": baseline_roster,
            "created": created_station,
            "createdAuthority": created_authority,
            "createdRoster": created_roster,
            "edited": edited_station,
            "editedAuthority": edited_authority,
            "secondCreated": second_station,
            "secondCreatedAuthority": second_authority,
            "thirdCreatedAuthority": third_authority,
            "sessionStart": session_station,
            "postDelete": restored_station,
            "postDeleteRoster": post_delete_roster,
            "deletedAgentReadback": deleted_created_readback,
            "selectedAfterDelete": selected_authority,
        }
        self.journey_evidence["selectors"] = dict(CORE_LIFECYCLE_SELECTORS)
        for assertion_id in (
            "agent.lifecycle.create.persisted",
            "agent.lifecycle.list.visible",
            "agent.lifecycle.select.chat-ready",
            "agent.lifecycle.edit.persisted",
            "agent.lifecycle.repeat-create.distinct",
            "agent.lifecycle.legacy-actions.cut",
            "agent.lifecycle.session-start.no-phantom-persistence",
            "agent.lifecycle.topic-load.failure-preserves-state",
            "agent.lifecycle.topic-load.retry-recovers",
            "agent.lifecycle.third-create.unique",
            "agent.lifecycle.delete.removed",
            "agent.lifecycle.deleted-selection.unavailable",
        ):
            self.assertions.append({"id": assertion_id, "status": "pass"})

    def prepare_cli_provider_suite(self) -> None:
        manifest = self.runtime_manifest
        contract = RuntimeReuseContract.from_dict({
            "scope": "suite", "entryCheckId": self.gate_id,
            "scenarioIds": [
                "turnless-session-hooks", "hooks-and-native-turn", "conversation-bindings",
                "native-file-delivery", "native-late-recapture",
                "selected-cli-review", "restart-cancel-reset", "credential-revocation",
            ],
            "maxProvisioningRuns": 1, "maxClientLaunches": 3,
            "minWarmReuseRate": 0.75, "requireAttachOnlyScenarios": True,
            "requireReceiverVisibleProof": True, "allowClientReplacement": True,
        })
        self.cli_provider_suite = SuiteRuntimeLedger(
            contract, suite_runtime_id=manifest["runId"],
            source_digest=manifest["source"].get("workspaceDigest", "").removeprefix("sha256:")
            if manifest["source"].get("workspaceDigest", "") not in {"", "clean"}
            else manifest["source"]["commit"],
            fixture_epoch=manifest["actorManifest"]["sha256"],
        )
        self.cli_provider_suite.record("provision", resource_id=manifest["runId"])
        self.cli_provider_scenario = ""

    def begin_cli_provider_scenario(self, scenario_id: str) -> None:
        require(not self.cli_provider_scenario, "An original CLI Scenario is still active")
        self.cli_provider_suite.record("scenario-start", scenario_id=scenario_id)
        self.cli_provider_scenario = scenario_id
        self.cli_provider_scenario_started = time.monotonic()

    def complete_cli_provider_scenario(self, action_step: str, screenshot: str) -> None:
        scenario = self.cli_provider_scenario
        require(bool(scenario), "CLI receiver evidence requires the original Scenario")
        require(any(step["step"] == action_step and step["status"] == "passed" for step in self.steps),
                "CLI Scenario has no successful original UI Step")
        require(bool(self.screenshots.get(screenshot)), "CLI Scenario has no actual receiver capture")
        self.cli_provider_suite.record(
            "ui-action", scenario_id=scenario, resource_id=action_step,
            duration_seconds=time.monotonic() - self.cli_provider_scenario_started,
        )
        self.cli_provider_suite.record(
            "receiver-assertion", scenario_id=scenario, resource_id=f"screenshots/{screenshot}.png",
        )
        self.cli_provider_suite.record("scenario-end", scenario_id=scenario)
        self.cli_provider_scenario = ""

    def finish_cli_provider_suite(self, cleanup: Mapping[str, Any]) -> dict[str, Any]:
        if self.cli_provider_scenario:
            self.cli_provider_suite.record("scenario-end", scenario_id=self.cli_provider_scenario)
            self.cli_provider_scenario = ""
        if cleanup.get("status") == "passed":
            self.cli_provider_suite.record("cleanup-complete")
        return self.cli_provider_suite.report()

    def prepare_cli_session_hook_fixture(self, agent_id: str, conversation_id: str,
                                         sample_id: str) -> Mapping[str, Any]:
        require(os.environ.get("PT_ACCEPTANCE_NATIVE_LOCAL") == "1",
                "Session HTTP Fixture requires the owned local Station runtime")
        self.cli_hook_http_root = self.run_root / "cli-session-hook-http"
        self.cli_hook_http_root.mkdir(mode=0o700)
        script = self.cli_hook_http_root / "server.py"
        script.write_text(MCP_FIXTURE_SCRIPT + "\n", encoding="utf-8")
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            self.cli_hook_http_port = reservation.getsockname()[1]
        environment = os.environ.copy()
        environment.update({
            "MCA_J04_STATE_DIR": str(self.cli_hook_http_root),
            "MCA_J04_SECRET_CANARY": secrets.token_urlsafe(32),
            "MCA_J04_TOOL_NAME": MCP_TOOL_NAME, "MCA_J04_RESULT_TEXT": MCP_RESULT_TEXT,
            "MCA_J04_BLOCK_ON_LAUNCH": "", "MCA_J04_TRANSPORT": "http",
            "MCA_J04_HTTP_PORT": str(self.cli_hook_http_port),
        })
        self.cli_hook_http_log = (self.cli_hook_http_root / "server.log").open("wb")
        self.cli_hook_http_process = subprocess.Popen(
            [sys.executable, str(script)], env=environment,
            stdout=self.cli_hook_http_log, stderr=subprocess.STDOUT,
        )
        wait_until(lambda: self.cli_hook_http_process.poll() is None
                   and port_open(self.cli_hook_http_port), "original HTTP MCP Fixture", timeout=15)
        name = f"cli-primary-{sample_id}-http"
        self.chat_mcp_fixture_names.append(name)
        return self.harness("prepareCliProviderSessionHooks", {
            "agentId": agent_id, "conversationId": conversation_id, "name": name,
            "url": f"http://127.0.0.1:{self.cli_hook_http_port}/mcp", "toolName": MCP_TOOL_NAME,
        }, timeout=120)

    def wait_cli_session_commit(self, operation_id: str, kind: str) -> Mapping[str, Any]:
        expected_status = "deleted" if kind == "delete" else "active"
        event = "SessionEnd" if kind == "delete" else "SessionStart"
        observations: dict[str, Any] = {
            "operationId": operation_id, "kind": kind, "readCount": 0,
        }
        self.station_readback[f"cliTurnless{event}CommitReadback"] = observations

        def committed() -> Mapping[str, Any] | None:
            value = self.harness("readCliProviderSessionOperation", {"operationId": operation_id})
            observations.setdefault("initial", value)
            observations["latest"] = value
            observations["readCount"] += 1
            # Delete starts from an existing row. Its presence precedes the
            # original deletion transaction and cannot establish that commit.
            return value if value.get("committed") and (
                value.get("conversation") or {}
            ).get("status") == expected_status else None

        return wait_until(committed, "one original lifecycle commit before approval", timeout=20)

    def run_cli_session_hooks(self, agent_id: str, agent_name: str, conversation_id: str,
                              sample_id: str, fixture: Mapping[str, Any]) -> None:
        self.begin_cli_provider_scenario("turnless-session-hooks")
        tool = fixture["tool"]
        target_conversation = ""
        evidence = []
        self.journey_evidence["cliTurnlessHooks"] = evidence

        def read_hook(name: str) -> Mapping[str, Any]:
            return self.harness("getCliProviderHooks", {"agentId": agent_id, "name": name})

        def open_surface() -> Mapping[str, Any]:
            return self.harness("openCliProviderHooks", {
                "agentId": agent_id, "conversationId": conversation_id, "httpToolName": tool["providerToolName"],
            })

        for count, (event, kind) in enumerate((("SessionStart", "create"), ("SessionEnd", "delete")), 1):
            name = f"cli-primary-{sample_id}-{event}"
            self.cli_provider_hook_names = [name]
            projection = self.step(f"open_turnless_{event}_hooks", open_surface)
            self.click_visible('[data-pt-agent-hooks] [role="tab"]', "original Hook rules", text="Rules")
            self.click_visible('[data-action-id="hooks.create"]', "create session Hook")
            self.replace_native_input('[data-pt-hook-editor] input[maxlength="128"]', name)
            self.click_visible('[data-pt-hook-editor] [role="combobox"][aria-label="Event"]', "Hook event")
            self.click_visible('[role="option"]', event, text=event)
            self.click_visible('[data-pt-hook-action="0"] [role="combobox"][aria-label="Action type"]',
                               "Hook action type")
            self.click_visible('[role="option"]', "authorized HTTP capability", text="Authorized HTTP request")
            self.click_visible('[data-pt-hook-action="0"] [role="combobox"][aria-label="Authorized capability"]',
                               "HTTP Hook capability")
            self.click_visible('[role="option"]', "original READY HTTP tool", text=projection["http"]["label"])
            self.replace_native_input('[data-pt-hook-action="0"] textarea', json.dumps({"sample": sample_id}))
            self.replace_native_input('[data-pt-hook-action="0"] input[type="number"]', "120000")
            self.step(f"save_turnless_{event}_hook_native", lambda: self.click_visible(
                '[data-action-id="hooks.editor.save"]', "save original session Hook"))
            rule = wait_until(lambda: next(iter(read_hook(name)["rules"]), None),
                              "original session rule persisted", timeout=15)
            self.click_visible('[data-pt-agent-hooks] [role="tab"]', "Agent Hook selection", text="Agents")
            self.click_visible('[data-pt-agent-hooks] [role="combobox"]', "choose original Agent")
            self.click_visible('[role="option"]', "original CLI Agent", text=f"CLI Provider {sample_id}")
            self.click_visible(
                f'[data-pt-agent-hooks] [role="switch"][aria-label="{name} · Apply to this Agent"]',
                "apply session Hook to original Agent")
            wait_until(lambda: rule["hookId"] in (read_hook(name).get("selection") or {}).get("hookIds", []),
                       "session Hook selection persisted", timeout=15)
            # Selection advances the Agent version. Reload original READY authority
            # before starting the one lifecycle operation, rather than reusing it.
            self.step(f"refresh_turnless_{event}_readiness", open_surface)
            operation = self.step(f"begin_turnless_{event}_operation", lambda: self.harness(
                "beginCliProviderSessionOperation", {
                    "agentId": agent_id, "sourceConversationId": conversation_id, "sampleId": sample_id,
                    "kind": kind, "conversationId": target_conversation or None,
                }))
            committed = self.step(f"wait_turnless_{event}_commit", lambda:
                                  self.wait_cli_session_commit(operation["operationId"], kind))
            target_conversation = committed["conversation"]["conversation_id"]
            require(not committed["settled"] and committed["messageCount"] == 0
                    and committed["conversation"]["status"] == ("deleted" if kind == "delete" else "active"),
                    "Session operation did not wait after its original zero-Turn commit")
            pending = self.step(f"wait_turnless_{event}_approval", lambda: wait_until(
                lambda: next((run for run in read_hook(name)["runs"]
                              if run["conversationId"] == target_conversation and run["event"] == event
                              and run["status"] == "started"
                              and (run.get("toolCall") or {}).get("status") == "waiting_approval"), None),
                "original turnless manual approval", timeout=20))
            self.station_readback[f"cliTurnless{event}Pending"] = {
                "committed": committed, "pending": pending,
            }
            require(not pending.get("turnId") and not pending.get("attemptId")
                    and pending["sessionId"] == target_conversation
                    and pending["toolCall"]["executionOwner"] == "station"
                    and bool(pending["toolCall"]["approvalId"]),
                    "Session approval invented a Turn or changed the original execution owner")
            counter = self.cli_hook_http_root / "side-effect-count"
            require((int(counter.read_text()) if counter.exists() else 0) == count - 1,
                    "HTTP Hook produced a side effect before its original decision")
            self.click_visible('[data-pt-agent-hooks] [role="tab"]', "original Hook runs", text="Runs")
            self.screenshots[f"cli-turnless-{event}-pending"] = self.driver.get_screenshot_as_png()
            self.step(f"approve_turnless_{event}_native", lambda: self.click_visible(
                f'[data-action-id="hooks.approve.{pending["runId"]}"]', "approve original session action"))
            completed = wait_until(
                lambda: next((run for run in read_hook(name)["runs"]
                              if run["runId"] == pending["runId"] and run["status"] == "completed"), None),
                "same turnless Hook completed", timeout=30)
            require(completed["toolCall"]["approvalId"] == pending["toolCall"]["approvalId"]
                    and int(completed["toolCall"]["decisionRevision"])
                    == int(pending["toolCall"]["decisionRevision"]) + 1,
                    "Session Hook did not consume the original approval revision once")
            joined = self.step(f"join_turnless_{event}_original_operation", lambda: self.harness(
                "joinCliProviderSessionOperation", {"operationId": operation["operationId"]}, timeout=130))
            require(joined["settled"] and joined["messageCount"] == 0
                    and joined["conversation"]["conversation_id"] == target_conversation,
                    "Joining substituted another lifecycle operation or created a Turn")
            receipt = json.loads((self.cli_hook_http_root / f"hook-receipt-{count}.json").read_text())
            require(int(counter.read_text()) == count and receipt["hookRunId"] == pending["runId"]
                    and receipt["arguments"] == {"sample": sample_id}
                    and receipt["payload"]["conversationId"] == target_conversation
                    and receipt["payload"]["sessionId"] == target_conversation
                    and not receipt["payload"].get("turnId") and not receipt["payload"].get("attemptId"),
                    "The actual HTTP effect lost its original request, arguments or turnless payload")
            self.screenshots[f"cli-turnless-{event}-completed"] = self.driver.get_screenshot_as_png()
            evidence.append({"event": event, "pending": pending, "completed": completed,
                             "committed": committed, "joined": joined, "receipt": receipt})
            self.click_visible('[data-pt-agent-hooks] [role="tab"]', "Agent Hook selection", text="Agents")
            self.click_visible('[data-pt-agent-hooks] [role="combobox"]', "choose original Agent")
            self.click_visible('[role="option"]', "original CLI Agent", text=f"CLI Provider {sample_id}")
            self.step(f"unselect_turnless_{event}_hook_native", lambda: self.click_visible(
                f'[data-pt-agent-hooks] [role="switch"][aria-label="{name} · Apply to this Agent"]',
                "remove completed session Hook from original Agent"))
            wait_until(lambda: rule["hookId"] not in (read_hook(name).get("selection") or {}).get("hookIds", []),
                       "completed session Hook selection removed", timeout=15)
            self.click_visible('[data-pt-agent-hooks] [role="tab"]', "original Hook rules", text="Rules")
            self.click_visible(f'[data-action-id="hooks.remove.{rule["hookId"]}"]', "delete owned session rule")
            self.click_visible('[data-action-id="hooks.delete.confirm"]', "confirm owned session rule deletion")
            wait_until(lambda: not read_hook(name)["rules"], "session Hook deleted", timeout=15)
            self.cli_provider_hook_names = []
        self.journey_evidence["cliTurnlessHooks"] = evidence
        self.complete_cli_provider_scenario("approve_turnless_SessionEnd_native", "cli-turnless-SessionEnd-completed")
        self.harness("openCliProviderConversation", {
            "agentId": agent_id, "agentName": agent_name, "conversationId": conversation_id,
        })

    def read_cli_review_persistence(
        self, agent_id: str, conversation_id: str, configuration: Mapping[str, Any],
    ) -> Mapping[str, Any]:
        """Read actual Review provenance without adding production projection fields."""
        import sqlite3
        from contextlib import closing
        from google.protobuf import descriptor_pb2, descriptor_pool, message_factory
        from google.protobuf.message import DecodeError
        from tooling.acceptance.gates.agent.runtime_snapshot_integrity import runtime_snapshot_hash
        from tooling.acceptance.fixtures.chat_native_reset import (
            acceptance_station_environment, verify_disposable_station_runtime,
        )

        environment = acceptance_station_environment(self.station_url, self.approved_profile)
        runtime = verify_disposable_station_runtime(environment)
        require(runtime.get("runtimeKind") == "local-source"
                and runtime.get("workspaceDigest") == self.runtime_manifest["source"]["workspaceDigest"],
                "CLI Review persistence requires the original current-source local Station")
        compiler = shutil.which("protoc")
        require(bool(compiler), "CLI Review snapshot proof requires the official protoc compiler")
        schema_file = self.run_root / "cli-review-runtime-schema.pb"
        compiled = subprocess.run([
            compiler, f"--proto_path={REPO_ROOT / 'model'}",
            f"--proto_path={Path(compiler).resolve().parent.parent / 'include'}",
            "--include_imports", f"--descriptor_set_out={schema_file}",
            "domain/agent/agent.proto",
        ], cwd=REPO_ROOT, capture_output=True, text=True, timeout=30)
        require(compiled.returncode == 0, "Original RuntimeSnapshot schema failed: " + compiled.stderr)
        descriptors = descriptor_pb2.FileDescriptorSet.FromString(schema_file.read_bytes())
        pool = descriptor_pool.DescriptorPool()
        for descriptor in descriptors.file:
            pool.Add(descriptor)
        snapshot_type = message_factory.GetMessageClass(
            pool.FindMessageTypeByName("peers_touch.model.agent.v1.RuntimeSnapshot"),
        )
        with closing(sqlite3.connect(
            Path(environment["PT_ACCEPTANCE_LOCAL_DATABASE"]).as_uri() + "?mode=ro",
            uri=True, timeout=10,
        )) as database:
            database.row_factory = sqlite3.Row
            database.execute("BEGIN")
            reviews = database.execute("""
                SELECT r.id, r.turn_id, r.credential_id, r.actions_taken, r.error_reason,
                       r.triggered_at, r.completed_at, t.provider_attempt_count,
                       t.provider_continuation_count, t.provider_retry_count, t.provider_auxiliary_count,
                       a.id AS attempt_id, a.runtime_snapshot, a.runtime_snapshot_hash
                  FROM agent_reviews r
                  JOIN agent_conversations c ON c.id=r.conversation_id AND c.agent_id=r.agent_id
                  JOIN agent_turns t ON t.id=r.turn_id AND t.conversation_id=c.id AND t.agent_id=r.agent_id
                  JOIN agent_turn_attempts a ON a.turn_id=t.id
                 WHERE r.agent_id=? AND r.conversation_id=? AND c.actor_ptid=?
                   AND a.attempt_index=(SELECT max(attempt_index) FROM agent_turn_attempts WHERE turn_id=t.id)
                 ORDER BY r.triggered_at
            """, (agent_id, conversation_id, self.actor_ptid)).fetchall()
            memories = database.execute("""
                SELECT m.id, m.source, m.source_turn_id, m.source_review_id
                  FROM agent_memories m
                  JOIN agent_reviews r ON r.id=m.source_review_id AND r.turn_id=m.source_turn_id
                 WHERE m.agent_id=? AND r.agent_id=? AND r.conversation_id=?
            """, (agent_id, agent_id, conversation_id)).fetchall()
        def safe_review(row):
            try:
                actions = json.loads(row["actions_taken"] or "[]")
            except (TypeError, ValueError):
                actions = None
            tools = []
            if isinstance(actions, list):
                for action in actions:
                    match = re.match(r"^[^:]+: (memory|skill_manage)\(", action) if isinstance(action, str) else None
                    tools.append({
                        "name": match.group(1) if match else "unknown",
                        "isError": isinstance(action, str) and action.endswith(" [error]"),
                    })
            return {
                "reviewId": row["id"], "turnId": row["turn_id"], "attemptId": row["attempt_id"],
                "recordId": row["credential_id"], "runtimeSnapshotHash": row["runtime_snapshot_hash"],
                "completed": bool(row["completed_at"]), "errorReasonPresent": bool(row["error_reason"]),
                "actionsValid": isinstance(actions, list), "actionCount": len(tools), "tools": tools,
                "providerAttemptCount": row["provider_attempt_count"],
                "providerContinuationCount": row["provider_continuation_count"],
                "providerRetryCount": row["provider_retry_count"],
                "providerAuxiliaryCount": row["provider_auxiliary_count"],
            }

        diagnostic = {
            "schemaHash": hashlib.sha256(schema_file.read_bytes()).hexdigest(),
            "reviews": [safe_review(row) for row in reviews],
            "memories": [dict(memory) for memory in memories],
        }
        self.journey_evidence.setdefault("cliReview", {})["persistenceDiagnostic"] = diagnostic
        require(bool(reviews) and bool(memories), "Actual CLI Review records or original Memory sources are absent")
        observations = []
        skill_mutated = False
        memory_review_ids = {memory["source_review_id"] for memory in memories if memory["source"] == "review"}
        for row in reviews:
            require(row["completed_at"] and not row["error_reason"],
                    f"Original CLI Review {row['id']} did not complete successfully")
            actions = json.loads(row["actions_taken"] or "[]")
            require(isinstance(actions, list) and len(actions) <= 8
                    and all(isinstance(action, str) and not action.endswith(" [error]") for action in actions),
                    "Actual CLI Review exceeded its native call bound or persisted a failed tool result")
            skill_mutated = skill_mutated or any(
                ": skill_manage(" in action and re.search(
                    r'(?<!\\)"action"\s*:\s*"(?:create|patch)"', action,
                ) for action in actions
            )
            raw = row["runtime_snapshot"]
            require(isinstance(raw, bytes) and bool(raw),
                    "Original CLI Review runtime snapshot integrity mismatch")
            try:
                snapshot = snapshot_type.FromString(raw)
                actual_hash = runtime_snapshot_hash(snapshot)
            except (DecodeError, ValueError) as error:
                raise JourneyError("Original CLI Review runtime snapshot integrity mismatch") from error
            require(actual_hash == row["runtime_snapshot_hash"],
                    "Original CLI Review runtime snapshot integrity mismatch")
            selection = snapshot.execution_selection
            require(selection.kind == 2 and snapshot.provider_record_id == configuration["recordId"]
                    and selection.record_id == configuration["recordId"]
                    and row["credential_id"] == configuration["recordId"]
                    and snapshot.provider_config_version == configuration["configVersion"]
                    and selection.target_id == configuration["targetId"],
                    "Actual CLI Review substituted its source executor, target or configuration")
            auxiliary = row["provider_auxiliary_count"]
            require(auxiliary == 1 and row["provider_attempt_count"]
                    == row["provider_continuation_count"] + row["provider_retry_count"] + auxiliary,
                    "CLI Review did not debit the original shared auxiliary budget once")
            duration = (datetime.fromisoformat(row["completed_at"])
                        - datetime.fromisoformat(row["triggered_at"])).total_seconds()
            require(0 <= duration <= 125,
                    "Actual CLI Review exceeded its 120-second execution plus bounded result persistence")
            observations.append({
                "reviewId": row["id"], "turnId": row["turn_id"], "attemptId": row["attempt_id"],
                "recordId": snapshot.provider_record_id, "configVersion": snapshot.provider_config_version,
                "targetId": selection.target_id, "runtimeSnapshotHash": row["runtime_snapshot_hash"],
                "tools": safe_review(row)["tools"], "providerAttemptCount": row["provider_attempt_count"],
                "providerContinuationCount": row["provider_continuation_count"],
                "providerRetryCount": row["provider_retry_count"], "providerAuxiliaryCount": auxiliary,
                "durationSeconds": duration,
            })
        require(any(row["reviewId"] in memory_review_ids for row in observations),
                "Review Memory is not linked to the actual original CLI Review")
        require(skill_mutated,
                "The actual original CLI Review did not create or update a Skill")
        return {
            "runtime": {key: runtime[key] for key in ("environment", "runtimeKind", "commit", "workspaceDigest")},
            "schemaHash": hashlib.sha256(schema_file.read_bytes()).hexdigest(),
            "reviews": observations, "memories": [dict(memory) for memory in memories],
        }

    def wait_cli_review_growth(
        self, agent_id: str, conversation_id: str, before: Mapping[str, Any],
        native_inputs: list[Mapping[str, Any]], configuration: Mapping[str, Any],
    ) -> Mapping[str, Any]:
        evidence = {"before": before, "nativeInputs": native_inputs, "state": "waiting"}
        self.journey_evidence["cliReview"] = evidence

        def observe():
            value = self.harness("getCliProviderGrowthEvidence", {
                "agentId": agent_id, "conversationId": conversation_id,
            })
            evidence["after"] = value
            return value if (
                value["snapshot"]["totalReviews"] > before["snapshot"]["totalReviews"]
                and any(item.get("source") == "review" and item.get("sourceTurnId")
                        for item in value["memories"])
                and len(value["skills"]) > len(before["skills"])
            ) else None

        try:
            result = wait_until(
                observe, "selected CLI Review saved original Memory and Skill", timeout=150,
            )
        except Exception:
            evidence["state"] = "failed"
            try:
                evidence["persistence"] = self.read_cli_review_persistence(
                    agent_id, conversation_id, configuration,
                )
            except Exception as error:
                evidence["persistenceFailure"] = {"type": type(error).__name__}
            raise
        evidence["state"] = "passed"
        return result

    def run_cli_provider(self) -> None:
        self.step("login", self.login)
        self.cli_provider_suite.record("login", resource_id=self.actor_ptid)
        self.step("navigate_to_agent", self.navigate_and_configure)
        sample_id = f"cli-{self.runtime_manifest.get('runId', '')}"
        self.cli_provider_sample_id = sample_id
        from tooling.acceptance.gates.agent.chat_dashboard_session import ChatDashboardSession

        if getattr(self, "dashboard", None) is None:
            self.dashboard = ChatDashboardSession(self)
            self.step("open_original_dashboard", self.dashboard.start)
            self.cli_provider_suite.record(
                "client-launch", resource_id=f"dashboard:{self.dashboard.process.pid}",
            )
        cli_configuration = self.step(
            "create_native_cli_configuration",
            lambda: self.dashboard.create_native_cli_fixture(
                f"CLI acceptance {sample_id} A",
            ),
        )
        provider_id = cli_configuration["providerId"]
        cli_configuration["configVersion"] = str(self.dashboard.api(
            "provider/get", {"provider_id": provider_id},
        )["provider"]["version"])
        model_id = self.profile_env.get("PT_CLI_MODEL_ID") or cli_configuration["modelIds"][0]
        require(model_id in cli_configuration["modelIds"],
                "The selected native model is absent from the actual CLI catalog")
        second_configuration = self.step(
            "create_second_native_cli_configuration",
            lambda: self.dashboard.create_native_cli_fixture(f"CLI acceptance {sample_id} B"),
        )
        second_model_id = (
            model_id if model_id in second_configuration["modelIds"]
            else second_configuration["modelIds"][0]
        )
        prepared = self.step(
            "discover_create_and_open_empty_topic",
            lambda: self.harness(
                "prepareCliProviderPrimary",
                {"sampleId": sample_id, "providerId": provider_id, "modelId": model_id},
                timeout=120,
            ),
        )
        require(
            isinstance(prepared, Mapping),
            "CLI Provider preparation returned invalid evidence",
        )
        fixture = prepared.get("fixture")
        provider = prepared.get("provider")
        prepared_station = prepared.get("station")
        prepared_receiver = prepared.get("receiver")
        require(
            isinstance(fixture, Mapping)
            and isinstance(provider, Mapping)
            and isinstance(prepared_station, Mapping)
            and isinstance(prepared_receiver, Mapping),
            "CLI Provider preparation evidence is incomplete",
        )
        agent_id = str(fixture.get("agentId") or "")
        agent_name = str(fixture.get("agentName") or "")
        conversation_id = str(fixture.get("conversationId") or "")
        require(
            bool(agent_id and agent_name and conversation_id),
            "CLI Provider fixture identity is incomplete",
        )
        self.cli_provider_fixture = {
            "agentId": agent_id,
            "agentName": agent_name,
            "conversationId": conversation_id,
            "priorSelection": str(fixture.get("priorSelection") or ""),
            "priorSurface": str(fixture.get("priorSurface") or "chat"),
        }
        self.lifecycle_fixture_ids.append(agent_id)
        require(
            provider.get("id") == provider_id
            and provider.get("executionSelection", {}).get("kind") == 2
            and provider.get("executionSelection", {}).get("record_id") == cli_configuration["recordId"]
            and provider.get("enabled") is True
            and provider.get("modelId") == model_id,
            "The actual native CLI configuration is not selectable",
        )
        require(
            prepared_receiver.get("visible") is True
            and prepared_receiver.get("providerId") == provider_id
            and prepared_receiver.get("modelId") == model_id
            and int(prepared_receiver.get("messageCount", -1)) == 0,
            "CLI Provider empty topic is not visible",
        )
        require(
            prepared_station.get("agentId") == agent_id
            and prepared_station.get("providerId") == provider_id
            and prepared_station.get("modelId") == model_id
            and prepared_station.get("executionSelection") == provider.get("executionSelection")
            and prepared_station.get("conversationId") == conversation_id
            and int(prepared_station.get("messageCount", -1)) == 0,
            "CLI Provider Agent or empty topic is not Station-backed",
        )
        cli_configuration["targetId"] = provider["executionSelection"]["target_id"]
        require(bool(cli_configuration["targetId"]), "The selected original CLI target is absent")
        growth_before = self.step("read_cli_growth_baseline", lambda: self.harness(
            "getCliProviderGrowthEvidence", {"agentId": agent_id, "conversationId": conversation_id},
        ))
        self.screenshots["cli-empty-topic"] = self.driver.get_screenshot_as_png()
        from tooling.acceptance.gates.agent.workspace_artifact_journey import (
            _stage_workspace, select_artifact_workspace,
        )

        workspace_source = self.run_root / "cli-workspace-input"
        workspace_source.mkdir()
        (workspace_source / "brief.md").write_text(
            f"CLI workspace {sample_id}\nRead items.csv and report the total.\n", encoding="utf-8",
        )
        (workspace_source / "items.csv").write_text("item,amount\nalpha,7\nbeta,11\n", encoding="utf-8")
        (workspace_source / "hook-decision.json").write_text('{"decision":"allow"}\n', encoding="utf-8")
        self.cli_provider_workspace = self.step(
            "stage_cli_native_workspace", lambda: _stage_workspace(self, workspace_source),
        )
        self.step("select_cli_native_workspace", lambda: select_artifact_workspace(
            self, self.cli_provider_workspace, wait_until, require,
        ))
        # The original capability Fixture binds the actual Desktop command;
        # Hook CRUD and its decision use the real shared Settings controls.
        bindings = self.step("prepare_cli_hook_ready_command", lambda: self.harness(
            "prepareWorkspaceArtifactFixture", {
                "agentId": agent_id, "includeCommand": True, "includeWrite": False,
            },
        ))
        require(any(row.get("capabilityId") == "shell.allowlist"
                    and row.get("approvalPolicy") == 1 for row in bindings),
                "The CLI Hook requires the original manual command capability")
        session_fixture = self.step("prepare_original_cli_http_hook_fixture", lambda:
            self.prepare_cli_session_hook_fixture(agent_id, conversation_id, sample_id))
        self.run_cli_session_hooks(agent_id, agent_name, conversation_id, sample_id, session_fixture)
        self.begin_cli_provider_scenario("hooks-and-native-turn")
        hook_name = f"cli-primary-{sample_id}-hook"
        reviewed_hook_name = f"{hook_name}-reviewed"
        self.cli_provider_hook_names = [hook_name, reviewed_hook_name]

        def read_hook(name: str) -> Mapping[str, Any]:
            return self.harness("getCliProviderHooks", {"agentId": agent_id, "name": name})

        def open_hook_surface() -> Mapping[str, Any]:
            return self.harness("openCliProviderHooks", {
                "agentId": agent_id, "conversationId": conversation_id,
            })

        hook_projection = self.step("open_cli_hook_management", open_hook_surface)
        self.step("create_cli_hook_native", lambda: self.click_visible(
            '[data-action-id="hooks.create"]', "create Hook",
        ))
        self.replace_native_input('[data-pt-hook-editor] input[maxlength="128"]', hook_name)
        self.click_visible(
            '[data-pt-hook-action="0"] [role="combobox"][aria-label="Authorized capability"]',
            "Hook capability",
        )
        self.click_visible('[role="option"]', "actual READY command",
                           text=hook_projection["command"]["label"])
        self.replace_native_input(
            '[data-pt-hook-action="0"] textarea',
            '{"command":"cat","args":["hook-decision.json"]}',
        )
        self.step("save_cli_hook_native", lambda: self.click_visible(
            '[data-action-id="hooks.editor.save"]', "save Hook",
        ))
        created_hook = wait_until(lambda: value if (value := read_hook(hook_name))["rules"] else None,
                                  "original Hook persisted")
        require(len(created_hook["rules"]) == 1, "The CLI Hook created duplicate rules")
        hook_id = created_hook["rules"][0]["hookId"]
        self.click_visible(f'[data-action-id="hooks.edit.{hook_id}"]', "edit original Hook")
        self.replace_native_input('[data-pt-hook-editor] input[maxlength="128"]', reviewed_hook_name)
        self.step("update_cli_hook_native", lambda: self.click_visible(
            '[data-action-id="hooks.editor.save"]', "save updated Hook",
        ))
        updated_hook = wait_until(
            lambda: value if (value := read_hook(reviewed_hook_name))["rules"] else None,
            "updated Hook persisted",
        )
        require(updated_hook["rules"][0]["hookId"] == hook_id
                and int(updated_hook["rules"][0]["version"])
                > int(created_hook["rules"][0]["version"]), "Hook edit lost its original identity")
        self.click_visible('[data-pt-agent-hooks] [role="tab"]', "Agent Hook selection", text="Agents")
        self.click_visible('[data-pt-agent-hooks] [role="combobox"]', "choose fixture Agent")
        self.click_visible('[role="option"]', "fixture Agent", text=f"CLI Provider {sample_id}")
        self.step("select_cli_hook_native", lambda: self.click_visible(
            f'[data-pt-agent-hooks] [role="switch"][aria-label="{reviewed_hook_name} · Apply to this Agent"]',
            "apply original Hook to this Agent",
        ))
        selected_hook = wait_until(
            lambda: value if hook_id in ((value := read_hook(reviewed_hook_name))
                                        .get("selection") or {}).get("hookIds", []) else None,
            "original Agent Hook selection persisted",
        )
        self.screenshots["cli-hook-selection"] = self.driver.get_screenshot_as_png()
        self.harness("openCliProviderConversation", {
            "agentId": agent_id, "agentName": agent_name, "conversationId": conversation_id,
        })

        self.step(
            "observe_before_native_send",
            lambda: self.harness("observeCliProviderPrimary", {"conversationId": conversation_id}),
        )
        self.step(
            "type_cli_input_native",
            lambda: self.replace_native_input(
                "[data-pt-agent-composer-input]",
                "Use your native Bash tool to run pwd exactly once, then reply with one short "
                f"sentence containing CLI-OK-{sample_id}. Do not write any files.",
            ),
        )
        self.step(
            "send_cli_input_native",
            lambda: self.click_visible("[data-pt-agent-composer-send]", "Send"),
        )
        pending_hook = self.step("wait_original_cli_hook_approval", lambda: wait_until(
            lambda: next((run for run in read_hook(reviewed_hook_name)["runs"]
                          if run["status"] == "started"
                          and (run.get("toolCall") or {}).get("status") == "waiting_approval"), None),
            "CLI Hook original manual approval", timeout=90,
        ))
        self.step("open_cli_hook_pending_decision", open_hook_surface)
        self.click_visible('[data-pt-agent-hooks] [role="tab"]', "original Hook runs", text="Runs")
        self.screenshots["cli-hook-waiting-approval"] = self.driver.get_screenshot_as_png()
        self.step("approve_cli_hook_native", lambda: self.click_visible(
            f'[data-action-id="hooks.approve.{pending_hook["runId"]}"]', "approve original command",
        ))
        completed_hook = wait_until(
            lambda: next((run for run in read_hook(reviewed_hook_name)["runs"]
                          if run["runId"] == pending_hook["runId"] and run["status"] == "completed"), None),
            "original command Hook completed", timeout=90,
        )
        require(completed_hook["toolCall"]["approvalId"] == pending_hook["toolCall"]["approvalId"]
                and int(completed_hook["toolCall"]["decisionRevision"])
                == int(pending_hook["toolCall"]["decisionRevision"]) + 1,
                "The Hook did not consume its original approval decision")
        self.screenshots["cli-hook-completed"] = self.driver.get_screenshot_as_png()
        self.harness("openCliProviderConversation", {
            "agentId": agent_id, "agentName": agent_name, "conversationId": conversation_id,
        })
        native_approval = self.step(
            "approve_original_cli_command_native",
            lambda: self.approve_cli_native_command(
                conversation_id, pending_hook["turnId"], pending_hook["attemptId"],
            ),
        )
        self.journey_evidence["cliNativeCommandApproval"] = native_approval
        executed = self.step(
            "send_stream_and_persist",
            lambda: self.harness(
                "executeCliProviderPrimary",
                {
                    "agentId": agent_id,
                    "agentName": agent_name,
                    "conversationId": conversation_id,
                    "sampleId": sample_id,
                    "providerId": provider_id,
                    "modelId": model_id,
                },
                timeout=360,
            ),
        )
        require(
            isinstance(executed, Mapping),
            "CLI Provider execution returned invalid evidence",
        )
        executed_fixture = executed.get("fixture")
        stream = executed.get("stream")
        executed_station = executed.get("station")
        executed_receiver = executed.get("receiver")
        require(
            isinstance(executed_fixture, Mapping)
            and isinstance(stream, Mapping)
            and isinstance(executed_station, Mapping)
            and isinstance(executed_receiver, Mapping),
            "CLI Provider execution evidence is incomplete",
        )
        turn_id = str(executed_fixture.get("turnId") or "")
        assistant_message_id = str(
            executed_fixture.get("assistantMessageId") or ""
        )
        assistant_content_hash = str(
            executed_fixture.get("assistantContentHash") or ""
        )
        require(
            bool(turn_id and assistant_message_id and assistant_content_hash),
            "CLI Provider terminal identity is incomplete",
        )
        require(
            int(stream.get("providerDeltaCount") or 0) >= 1
            and int(stream.get("textLength") or 0) > 0
            and stream.get("allStationDelivered") is True,
            "CLI Provider did not deliver a Station-backed stream",
        )
        require(
            executed_station.get("providerId") == provider_id
            and executed_station.get("modelId") == model_id
            and int(executed_station.get("runtimeKind") or 0) == 2
            and bool(executed_station.get("externalSessionId"))
            and executed_station.get("assistantStatus") == "completed"
            and executed_station.get("turnId") == turn_id
            and executed_station.get("assistantContentHash")
            == assistant_content_hash,
            "CLI Provider terminal response is not Station-authoritative",
        )
        require(
            executed_receiver.get("visible") is True
            and executed_receiver.get("terminalStatus") == "completed"
            and executed_receiver.get("contentHash") == assistant_content_hash,
            "CLI Provider terminal response is not visible",
        )
        self.screenshots["cli-first-terminal"] = self.driver.get_screenshot_as_png()
        self.step("open_cli_hook_for_delete", open_hook_surface)
        self.click_visible('[data-pt-agent-hooks] [role="tab"]', "original Hook rules", text="Rules")
        self.click_visible(f'[data-action-id="hooks.remove.{hook_id}"]', "remove owned Hook")
        self.step("delete_cli_hook_native", lambda: self.click_visible(
            '[data-action-id="hooks.delete.confirm"]', "confirm owned Hook removal",
        ))
        wait_until(lambda: not read_hook(reviewed_hook_name)["rules"], "original Hook deletion persisted")
        self.screenshots["cli-hook-deleted"] = self.driver.get_screenshot_as_png()
        self.cli_provider_hook_names = []
        self.harness("openCliProviderConversation", {
            "agentId": agent_id, "agentName": agent_name, "conversationId": conversation_id,
        })
        self.journey_evidence["cliHooks"] = {
            "projection": hook_projection, "created": created_hook, "updated": updated_hook,
            "selected": selected_hook, "pending": pending_hook, "completed": completed_hook,
            "deleted": True,
        }
        self.complete_cli_provider_scenario("delete_cli_hook_native", "cli-hook-deleted")
        self.begin_cli_provider_scenario("conversation-bindings")

        def select_and_send_native(configuration: Mapping[str, Any], selected_model: str,
                                   label: str) -> Mapping[str, Any]:
            return self.with_cli_model_selection_native(
                str(configuration["providerId"]), selected_model, label,
                lambda: send_selected_native(configuration, selected_model, label),
            )

        def send_selected_native(configuration: Mapping[str, Any], selected_model: str,
                                 label: str) -> Mapping[str, Any]:
            self.harness("observeCliProviderPrimary", {"conversationId": conversation_id})
            self.replace_native_input(
                "[data-pt-agent-composer-input]",
                f"Reply with one short sentence containing CLI-{label}-{sample_id}.",
            )
            self.click_visible("[data-pt-agent-composer-send]", "Send")
            return self.harness("executeCliProviderPrimary", {
                "agentId": agent_id, "agentName": agent_name,
                "conversationId": conversation_id, "sampleId": sample_id,
                "providerId": configuration["providerId"], "modelId": selected_model,
            }, timeout=360)

        second_execution = self.step(
            "switch_cli_a_to_b_native",
            lambda: select_and_send_native(second_configuration, second_model_id, "B"),
        )
        resumed_execution = self.step(
            "switch_cli_b_back_to_a_native",
            lambda: select_and_send_native(cli_configuration, model_id, "A"),
        )
        require(
            second_execution["station"]["externalSessionId"]
            != executed_station["externalSessionId"]
            and resumed_execution["station"]["externalSessionId"]
            == executed_station["externalSessionId"]
            and resumed_execution["station"]["conversationId"] == conversation_id,
            "A→B→A did not preserve distinct native bindings in the same Conversation",
        )
        self.screenshots["cli-resumed-a"] = self.driver.get_screenshot_as_png()
        self.complete_cli_provider_scenario("switch_cli_b_back_to_a_native", "cli-resumed-a")
        self.begin_cli_provider_scenario("native-file-delivery")

        def send_current_cli_native(content: str) -> Mapping[str, Any]:
            self.harness("observeCliProviderPrimary", {"conversationId": conversation_id})
            prior_turn_id = str((self.runtime_snapshot().get("operation") or {}).get("turnId") or "")
            self.replace_native_input("[data-pt-agent-composer-input]", content)
            self.click_visible("[data-pt-agent-composer-send]", "Send native file task")
            self.wait_cli_native_task(conversation_id, prior_turn_id)
            # Earlier artifact inspection may detach the reader from the
            # tail. Use the real request navigator before reading its reply;
            # do not assume a virtualized offscreen row is already mounted.
            self.press_native_key(NativeKey.END, selector=".pt-conversation-index-rail")
            self.press_native_key(NativeKey.ENTER, selector=".pt-conversation-index-rail")
            return self.harness("executeCliProviderPrimary", {
                "agentId": agent_id, "agentName": agent_name, "conversationId": conversation_id,
                "sampleId": sample_id, "providerId": provider_id, "modelId": model_id,
            }, timeout=360)

        from tooling.acceptance.gates.agent.workspace_artifact_journey import run_cli_workspace_artifact

        artifact_delivery = run_cli_workspace_artifact(
            self, send_current_cli_native, wait_until, require,
        )
        self.journey_evidence["cliArtifactDelivery"] = artifact_delivery
        self.complete_cli_provider_scenario("reopen_cli_download_native", "cli-reopened-download")
        self.begin_cli_provider_scenario("native-late-recapture")
        from tooling.acceptance.gates.agent.workspace_artifact_journey import run_cli_native_recapture

        recapture = run_cli_native_recapture(self, send_current_cli_native, wait_until, require)
        self.journey_evidence["cliNativeRecapture"] = recapture
        self.complete_cli_provider_scenario("open_recaptured_cli_artifact_native", "cli-capture-recovered")
        self.begin_cli_provider_scenario("selected-cli-review")
        self.harness("openCliProviderConversation", {
            "agentId": agent_id, "agentName": agent_name, "conversationId": conversation_id,
        })
        review_inputs = []
        review_history = (
            "We verified a native file-delivery workflow: read items.csv with the native file tool, "
            "write report.md with the native Write tool, then compare the complete immutable AFTER "
            "original with the requested UTF-8 bytes, size and SHA-256. Keep the input CSV unchanged.",
            "We verified the next delivery steps: retain the same artifact's private Station copy, "
            "Save its original through the native dialog, and reopen that saved file in the system "
            "editor. All three byte comparisons matched; a message preview alone is insufficient.",
            "We verified HTML dependency recovery: native file editing produced index.html with one "
            "LF while theme.css was intentionally missing. The original activity retained one "
            "capture failure and no incomplete bundle was published as a complete artifact.",
            "We restored theme.css in that same workspace, clicked Retry on the original native "
            "activity, and opened the recovered bundle. The Turn, attempt, native item, entry bytes "
            "and previous event hashes stayed unchanged. Restore dependencies without rewriting "
            "the original entry or replacing the failed activity.",
            "I will reuse this checked read/write, immutable-original delivery and same-item "
            "dependency-recovery procedure for future CSV reports and HTML bundles. My durable "
            "preference is concise UTF-8 reports with an explicit total. The reusable procedure "
            "should distinguish complete original bytes from previews and preserve failure lineage.",
        )
        for number, history in enumerate(review_history):
            latest_execution = self.step(
                f"send_cli_review_history_native_{number + 1}",
                lambda number=number, history=history: send_current_cli_native(
                    history + " Do not run tools or write files in this response; "
                    f"reply only with 'Noted {number + 1}'."
                ),
            )
            review_inputs.append(latest_execution)
        growth_after = self.step("wait_real_cli_review_memory_and_skill", lambda:
            self.wait_cli_review_growth(
                agent_id, conversation_id, growth_before, review_inputs, cli_configuration,
            ))
        review_persistence = self.step("read_original_cli_review_persistence", lambda:
            self.read_cli_review_persistence(agent_id, conversation_id, cli_configuration))
        self.journey_evidence["cliReview"]["persistence"] = review_persistence
        self.step("open_cli_review_results", lambda: self.harness("openCliProviderGrowth", {}))
        self.click_visible(".sc-growth__controls [role=\"combobox\"]", "choose the reviewed Agent")
        self.step("select_cli_reviewed_agent_native", lambda: self.click_visible(
            '[role="option"]', "the original reviewed CLI Agent", text=f"CLI Provider {sample_id}",
        ))
        wait_until(
            lambda: state if (state := self.visible_element_state(".sc-growth"))
            and any(skill["name"] in state["text"] for skill in growth_after["skills"]) else None,
            "actual CLI Review Skill visible in original settings",
        )
        self.screenshots["cli-review-results"] = self.driver.get_screenshot_as_png()
        self.complete_cli_provider_scenario("select_cli_reviewed_agent_native", "cli-review-results")
        self.harness("openCliProviderConversation", {
            "agentId": agent_id, "agentName": agent_name, "conversationId": conversation_id,
        })
        # Restart restores the latest actual Turn, after returning to A.
        turn_id = latest_execution["fixture"]["turnId"]
        assistant_message_id = latest_execution["fixture"]["assistantMessageId"]
        assistant_content_hash = latest_execution["fixture"]["assistantContentHash"]

        self.begin_cli_provider_scenario("restart-cancel-reset")
        self.step("restart_native_client", self.restart_native_runtime)
        self.cli_provider_suite.record(
            "client-replacement", resource_id=f'{self.client["id"]}:{self.tauri_driver.process_id}',
        )
        self.step(
            "station_transport_health_after_restart",
            self.verify_station_transport_health,
        )
        self.step("configure_station_after_restart", self.configure_station)
        self.step("login_after_restart", self.login)
        self.step("navigate_after_restart", self.navigate_and_configure)
        restored = self.step(
            "restore_station_conversation_after_restart",
            lambda: self.restore_cli_provider_native(
                {
                    "agentId": agent_id,
                    "agentName": agent_name,
                    "conversationId": conversation_id,
                    "turnId": turn_id,
                    "assistantMessageId": assistant_message_id,
                    "assistantContentHash": assistant_content_hash,
                    "providerId": provider_id,
                    "modelId": model_id,
                },
            ),
        )
        require(
            isinstance(restored, Mapping),
            "CLI Provider restart restoration returned invalid evidence",
        )
        restored_station = restored.get("station")
        restored_receiver = restored.get("receiver")
        require(
            isinstance(restored_station, Mapping)
            and isinstance(restored_receiver, Mapping)
            and restored_station.get("conversationId") == conversation_id
            and restored_station.get("turnId") == turn_id
            and restored_station.get("assistantContentHash")
            == assistant_content_hash,
            "CLI Provider Station state changed across native restart",
        )
        require(
            restored_receiver.get("visible") is True
            and restored_receiver.get("currentSessionKey") == conversation_id
            and restored_receiver.get("assistantMessageId")
            == assistant_message_id
            and restored_receiver.get("terminalStatus") == "completed"
            and restored_receiver.get("contentHash")
            == assistant_content_hash,
            "CLI Provider response was not restored in the native client",
        )
        self.screenshots["cli-restored-terminal"] = self.driver.get_screenshot_as_png()
        self.replace_native_input(
            "[data-pt-agent-composer-input]",
            "Explain how a command-line process starts, streams output and stops. "
            "Give a detailed answer in several paragraphs.",
        )
        self.step("send_cancellable_cli_input_native", lambda: self.click_visible(
            "[data-pt-agent-composer-send]", "Send cancellable CLI input",
        ))
        active = self.step(
            "wait_original_cli_turn_admission",
            lambda: self.wait_cli_cancellation_admission(conversation_id),
        )
        self.step("cancel_cli_turn_native", lambda: self.click_visible(
            "[data-pt-agent-stop]", "Stop the original CLI Turn",
        ))
        cancellation = self.step("read_original_cli_cancellation", lambda: self.harness(
            "readCliProviderCancellation", {
                "conversationId": conversation_id, "turnId": active["turnId"],
            }, timeout=90,
        ))
        binding_after_cancel = cancellation["conversation"].get("runtime_binding") or {}
        require(cancellation.get("visible") is True
                and binding_after_cancel.get("external_session_id")
                == active["runtimeSnapshot"]["externalSessionId"]
                and str(binding_after_cancel.get("external_session_epoch"))
                == active["runtimeSnapshot"]["externalSessionEpoch"],
                "Cancellation lost the recoverable original CLI binding or visible terminal")
        self.screenshots["cli-cancelled-terminal"] = self.driver.get_screenshot_as_png()
        reset = self.step("reset_original_cli_runtime_and_replay", lambda: self.harness(
            "resetCliProviderRuntime", {"conversationId": conversation_id}, timeout=120,
        ))
        require(reset.get("historyUnchanged") is True,
                "Runtime reset deleted completed Conversation history")
        self.journey_evidence["cliLifecycle"] = {"cancellation": cancellation, "reset": reset}
        self.complete_cli_provider_scenario("cancel_cli_turn_native", "cli-cancelled-terminal")
        self.begin_cli_provider_scenario("credential-revocation")

        self.step(
            "revoke_native_account_ui",
            lambda: self.dashboard.call("revoke-native-cli", {"providerId": provider_id}),
        )
        failed = self.step(
            "reject_revoked_selection_without_fabricated_completion",
            lambda: self.harness(
                "executeCliProviderFailure",
                {"providerId": provider_id, "conversationId": conversation_id},
                timeout=120,
            ),
        )
        require(
            isinstance(failed, Mapping),
            "CLI Provider failure journey returned invalid evidence",
        )
        failed_station = failed.get("station")
        failed_receiver = failed.get("receiver")
        require(
            isinstance(failed_station, Mapping)
            and isinstance(failed_receiver, Mapping),
            "CLI Provider failure evidence is incomplete",
        )
        require(
            failed_station.get("rejected") is True
            and bool(failed_station.get("rejectionCode"))
            and failed_station.get("catalogExcluded") is True
            and failed_station.get("historyUnchanged") is True,
            "The revoked native configuration was admitted or changed history",
        )
        require(
            failed_receiver.get("visible") is True,
            "Credential revocation removed the existing Conversation surface",
        )
        self.screenshots["cli-revoked-existing-conversation"] = self.driver.get_screenshot_as_png()
        self.complete_cli_provider_scenario(
            "revoke_native_account_ui", "cli-revoked-existing-conversation",
        )

        product_cleanup = self.step(
            "cleanup_cli_provider_fixture",
            lambda: self.harness(
                "cleanupCliProviderPrimary",
                {
                    "agentId": agent_id,
                    "conversationId": conversation_id,
                    "priorSelection": self.cli_provider_fixture[
                        "priorSelection"
                    ],
                    "priorSurface": self.cli_provider_fixture["priorSurface"],
                },
                timeout=120,
            ),
        )
        require(
            isinstance(product_cleanup, Mapping)
            and product_cleanup.get("status") == "clean",
            "CLI Provider product fixture cleanup failed",
        )
        self.lifecycle_fixture_ids.remove(agent_id)
        self.cli_provider_fixture = None

        self.dom_evidence["cliProvider"] = {
            "prepared": dict(prepared_receiver),
            "completed": dict(executed_receiver),
            "restored": dict(restored_receiver),
            "failure": dict(failed_receiver),
        }
        self.station_readback["cliProvider"] = {
            "prepared": dict(prepared_station),
            "completed": dict(executed_station),
            "restored": dict(restored_station),
            "failure": dict(failed_station),
        }
        self.journey_evidence["cliProvider"] = {
            "provider": dict(provider),
            "nativeConfiguration": dict(cli_configuration),
            "stream": dict(stream),
            "bindingSwitch": {
                "second": second_execution, "resumed": resumed_execution,
            },
            "failure": dict(failed),
            "productCleanup": dict(product_cleanup),
        }
        for assertion_id in (
            "agent.cli-provider.catalog.discoverable",
            "agent.cli-provider.credentials.native-write-only",
            "agent.cli-provider.agent.persisted",
            "agent.cli-provider.empty-topic.visible",
            "agent.cli-provider.send.accepted",
            "agent.cli-provider.stream.delta-observed",
            "agent.cli-provider.terminal.station-backed",
            "agent.cli-provider.terminal.visible",
            "agent.cli-provider.restart.restored",
            "agent.cli-provider.bindings.distinct",
            "agent.cli-provider.bindings.resumed",
            "agent.cli-provider.native-artifact.original-read",
            "agent.cli-provider.native-artifact.native-save-reopen",
            "agent.cli-provider.native-artifact.same-source-recapture",
            "agent.cli-provider.native-artifact.failure-retained",
            "agent.cli-provider.review.native-memory",
            "agent.cli-provider.review.native-skill",
            "agent.cli-provider.hooks.crud-native",
            "agent.cli-provider.hooks.ready-command",
            "agent.cli-provider.hooks.original-approval",
            "agent.cli-provider.hooks.turnless-session-start",
            "agent.cli-provider.hooks.turnless-session-end",
            "agent.cli-provider.cancel.binding-preserved",
            "agent.cli-provider.reset.history-preserved",
            "agent.cli-provider.reset.idempotent",
            "agent.cli-provider.revocation.catalog-excluded",
            "agent.cli-provider.revocation.context-preserved",
            "agent.cli-provider.failure.station-backed",
            "agent.cli-provider.failure.no-fabricated-completion",
            "agent.cli-provider.cleanup.clean",
        ):
            self.assertions.append({"id": assertion_id, "status": "pass"})

    def with_cli_model_selection_native(
        self, provider_id: str, model_id: str, label: str,
        send: Callable[[], Mapping[str, Any]],
    ) -> Mapping[str, Any]:
        """Observe the original native action without delaying its Send."""
        self.click_visible("[data-pt-agent-model-picker]", "model picker")
        selector = (
            f'[data-pt-agent-model-provider="{provider_id}"]'
            f'[data-pt-agent-model-id="{model_id}"]'
        )
        wait_until(
            lambda: self._visible_web_element(selector, allow_scroll=True),
            f"CLI configuration {label} is rendered",
        )
        before = self.driver.execute_script(
            """
            const selector = arguments[0];
            if (window.__ptCliModelClick) throw Error('CLI click observer already active');
            const target = document.querySelector(selector);
            if (!target) throw Error('CLI click observer target missing');
            const rect = element => {
              if (!element) return null;
              const {x, y, width, height} = element.getBoundingClientRect();
              return {x, y, width, height};
            };
            const events = [];
            const read = () => {
              const picker = document.querySelector('[data-pt-agent-model-picker]');
              const current = document.querySelector(selector);
              const animations = [];
              for (let node = current; node; node = node.parentElement) {
                for (const animation of node.getAnimations()) {
                  animations.push({state: animation.playState, time: animation.currentTime,
                    timing: animation.effect?.getComputedTiming(), tag: node.tagName});
                }
              }
              return {
                targetRect: rect(current), pickerRect: rect(picker), animations,
                providerId: picker?.dataset.ptAgentSelectedProvider ?? '',
                modelId: picker?.dataset.ptAgentSelectedModel ?? '',
                menuClass: current?.closest('[role="menu"]')?.className ?? '',
                events: [...events],
              };
            };
            const listen = event => {
              if (events.length >= 16) return;
              const target = document.querySelector(selector);
              const path = event.composedPath();
              const node = event.target;
              events.push({
                type: event.type, trusted: event.isTrusted,
                x: event.clientX, y: event.clientY,
                matched: Boolean(target && path.includes(target)),
                tag: node?.tagName ?? '', role: node?.getAttribute?.('role') ?? '',
                actionId: node?.closest?.('[data-action-id]')?.dataset.actionId ?? '',
                targetRect: rect(target),
              });
            };
            const types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'];
            types.forEach(type => document.addEventListener(type, listen, true));
            window.__ptCliModelClick = {read, dispose: () => {
              types.forEach(type => document.removeEventListener(type, listen, true));
              delete window.__ptCliModelClick;
            }};
            return read();
            """,
            selector,
        )
        observation: dict[str, Any] = {
            "providerId": provider_id, "modelId": model_id, "label": label,
            "before": before,
        }
        self.dom_evidence.setdefault("cliModelClicks", []).append(observation)
        try:
            self.click_visible(selector, f"native CLI configuration {label}")
            observation["afterClick"] = self.driver.execute_script(
                "return window.__ptCliModelClick.read();",
            )
            return send()
        finally:
            try:
                observation["afterSend"] = self.driver.execute_script(
                    """
                    const observer = window.__ptCliModelClick;
                    if (!observer) throw Error('CLI click observer missing');
                    try { return observer.read(); } finally { observer.dispose(); }
                    """,
                )
            except Exception as error:
                # Diagnostics must not replace the original action/Turn failure.
                observation["diagnosticError"] = str(error)

    def run_minimum_usable_chat(self) -> None:
        self.step("login", self.login)
        self.step("navigate_to_agent", self.navigate_and_configure)
        capability_sessions = self.step(
            "native_capability_session_ready",
            lambda: self.harness(
                "getFoundationCapabilitySessions",
                timeout=240,
            ),
        )
        selected_session = (
            capability_sessions.get("selectedStationSession")
            if isinstance(capability_sessions, Mapping)
            else None
        )
        require(
            isinstance(selected_session, Mapping)
            and selected_session.get("ptid") == self.actor_ptid
            and bool(selected_session.get("session_id")),
            "minimum usable Agent Chat capability session is unavailable",
        )
        run_id = str(self.runtime_manifest.get("runId") or "")
        sample_id = f"amu-{run_id}"
        server_name = f"amu-mcp-{run_id.lower()}"
        expected_assistant_response = "Minimum usable Agent response."
        fixture_root = Path(tempfile.mkdtemp(prefix="pt-agent-amu-mcp-"))
        fixture_script = fixture_root / "server.py"
        fixture_script.write_text(MCP_FIXTURE_SCRIPT + "\n", encoding="utf-8")
        fixture_script.chmod(0o700)
        secret_canary = f"pt-agent-amu-{secrets.token_urlsafe(32)}"
        secret_digest = hashlib.sha256(secret_canary.encode("utf-8")).hexdigest()
        deployment_environment = self.profile_env.get(
            "PT_STATION_DEPLOY_ENV",
            "",
        ).strip()
        require(
            bool(deployment_environment),
            "minimum usable Agent Chat requires a Station deployment identity",
        )

        self.minimum_fixture_root = fixture_root
        self.minimum_provider_fixture = OpenAIProviderFixture(
            tool_name="local_mcp",
            tool_arguments={
                "server_name": server_name,
                "tool_name": MCP_TOOL_NAME,
                "arguments": {"sample": "minimum-usable-agent-chat"},
            },
            expected_tool_result=MCP_RESULT_TEXT,
            terminal_content=expected_assistant_response,
            thread_name="agent-minimum-usable-provider-fixture",
        )
        self.minimum_provider_bridge = RemoteProviderBridge(
            deployment_environment,
            artifact_prefix="agent-minimum-usable-provider",
        )
        self.step(
            "start_direct_model_provider_fixture",
            self.minimum_provider_fixture.start,
        )
        provider_base_url = self.step(
            "bridge_direct_model_provider_to_station",
            lambda: self.minimum_provider_bridge.start(
                self.minimum_provider_fixture.port,
                run_id,
            ),
        )
        prepared = self.step(
            "configure_select_bind_send_and_complete",
            lambda: self.harness(
                "runMcpLifecycleDevelopment",
                {
                    "phase": "prepare",
                    "sampleId": sample_id,
                    "serverName": server_name,
                    "providerBaseUrl": provider_base_url,
                    "providerApiKey": self.minimum_provider_fixture.api_key,
                    "command": sys.executable,
                    "args": [str(fixture_script)],
                    "env": {
                        "MCA_J04_STATE_DIR": str(fixture_root),
                        "MCA_J04_SECRET_CANARY": secret_canary,
                        "MCA_J04_BLOCK_ON_LAUNCH": str(MCP_BLOCK_ON_LAUNCH),
                        "MCA_J04_TOOL_NAME": MCP_TOOL_NAME,
                        "MCA_J04_RESULT_TEXT": MCP_RESULT_TEXT,
                    },
                    "toolName": MCP_TOOL_NAME,
                    "expectedResult": MCP_RESULT_TEXT,
                    "expectedAssistantResponse": expected_assistant_response,
                },
                timeout=900,
            ),
        )
        require(
            isinstance(prepared, Mapping),
            "minimum usable Agent Chat preparation returned invalid evidence",
        )
        prepared_assertions = prepared.get("assertions")
        expected_prepared_assertions = {
            "manifestAndConfigurationVisible",
            "installTestConnectSucceeded",
            "authoritativeBindingReady",
            "directModelAgentSelected",
            "governedMcpInvocationSucceeded",
            "finalAssistantVisibleAndPersisted",
            "cancellationVisibleAndTerminal",
            "retryRestoredConnection",
            "stationReplayEqual",
            "toolLineageComplete",
        }
        require(
            isinstance(prepared_assertions, Mapping)
            and set(prepared_assertions) == expected_prepared_assertions
            and all(value is True for value in prepared_assertions.values()),
            "minimum usable Agent Chat preparation assertions failed",
        )
        prepared_receiver = prepared.get("receiver-dom")
        prepared_tool_call = (
            prepared_receiver.get("toolCall")
            if isinstance(prepared_receiver, Mapping)
            else None
        )
        prepared_assistant = (
            prepared_receiver.get("assistant")
            if isinstance(prepared_receiver, Mapping)
            else None
        )
        require(
            isinstance(prepared_tool_call, Mapping)
            and prepared_tool_call.get("visible") is True
            and prepared_tool_call.get("status") == "success"
            and isinstance(prepared_assistant, Mapping)
            and prepared_assistant.get("visible") is True
            and prepared_assistant.get("terminalStatus") == "completed",
            "minimum usable Agent Chat receiver evidence is incomplete",
        )
        state = prepared.get("state")
        require(
            isinstance(state, Mapping),
            "minimum usable Agent Chat preparation omitted recovery state",
        )
        self.minimum_harness_state = dict(state)

        self.step("restart_native_client", self.restart_native_runtime)
        self.step(
            "station_transport_health_after_restart",
            self.verify_station_transport_health,
        )
        self.step("configure_station_after_restart", self.configure_station)
        self.step("login_after_restart", self.login)
        self.step("navigate_after_restart", self.navigate_and_configure)
        recovered = self.step(
            "recover_agent_conversation_and_capability",
            lambda: self.harness(
                "runMcpLifecycleDevelopment",
                {
                    "phase": "recover",
                    "sampleId": sample_id,
                    "serverName": server_name,
                    "state": self.minimum_harness_state,
                },
                timeout=600,
            ),
        )
        require(
            isinstance(recovered, Mapping),
            "minimum usable Agent Chat recovery returned invalid evidence",
        )
        recovered_assertions = recovered.get("assertions")
        recovered_cleanup = recovered.get("cleanup")
        expected_recovered_assertions = {
            "restartInvalidatedConnection",
            "priorOperationsRemainTerminal",
            "bindingSurvivedRestart",
            "agentAndDirectModelSurvivedRestart",
            "conversationAndFinalReplySurvivedRestart",
            "reconnectRestoredConnection",
            "cleanupComplete",
        }
        require(
            isinstance(recovered_assertions, Mapping)
            and set(recovered_assertions) == expected_recovered_assertions
            and all(value is True for value in recovered_assertions.values()),
            "minimum usable Agent Chat recovery assertions failed",
        )
        recovered_receiver = recovered.get("receiver-dom")
        restored_conversation = (
            recovered_receiver.get("restoredConversation")
            if isinstance(recovered_receiver, Mapping)
            else None
        )
        require(
            isinstance(restored_conversation, Mapping)
            and restored_conversation.get("visible") is True
            and restored_conversation.get("terminalStatus") == "completed",
            "minimum usable Agent Chat restart receiver evidence is incomplete",
        )
        require(
            isinstance(recovered_cleanup, Mapping)
            and recovered_cleanup.get("status") == "clean",
            "minimum usable Agent Chat product cleanup failed",
        )
        self.minimum_harness_state = None

        process_evidence = self.step(
            "verify_mcp_process_cleanup",
            lambda: inspect_mcp_fixture(
                fixture_root,
                expected_secret_digest=secret_digest,
                expected_launch_count=6,
            ),
        )
        require(
            process_evidence.get("sideEffectCount") == 1
            and process_evidence.get("allProcessesReaped") is True
            and process_evidence.get("allPortsReleased") is True,
            "minimum usable Agent Chat MCP process cleanup is incomplete",
        )
        provider_requests = self.minimum_provider_fixture.snapshot()
        require(
            len(provider_requests) == 2
            and provider_requests[0].get("hasToolResult") is False
            and provider_requests[1].get("hasToolResult") is True
            and provider_requests[1].get("hasExpectedToolResult") is True,
            "minimum usable Agent Chat Direct Model sequence is invalid",
        )

        self.dom_evidence["minimumUsableChat"] = {
            "prepared": prepared.get("receiver-dom"),
            "recovered": recovered.get("receiver-dom"),
        }
        self.station_readback["minimumUsableChat"] = {
            "prepared": prepared.get("station-readback"),
            "recovered": recovered.get("station-readback"),
        }
        self.journey_evidence["minimumUsableChat"] = {
            "capabilitySession": {
                "actorId": selected_session.get("ptid"),
                "sessionId": selected_session.get("session_id"),
            },
            "preparedAssertions": dict(prepared_assertions),
            "recoveredAssertions": dict(recovered_assertions),
            "providerRequests": provider_requests,
            "processEvidence": process_evidence,
        }
        for assertion_id in (
            "agent.minimum.agent-config.selected",
            "agent.minimum.direct-model.selected",
            "agent.minimum.mcp.binding-ready",
            "agent.minimum.message.sent",
            "agent.minimum.governed-execution.completed",
            "agent.minimum.final-response.visible",
            "agent.minimum.restart.conversation-restored",
            "agent.minimum.restart.final-response-restored",
            "agent.minimum.cleanup.clean",
        ):
            self.assertions.append({"id": assertion_id, "status": "pass"})

    def read_cli_native_command(
        self, conversation_id: str, turn_id: str, attempt_id: str,
        tool_call_id: str = "", tool_name: str = "native_command",
    ) -> Mapping[str, Any] | None:
        require(bool(conversation_id and turn_id and attempt_id),
                "Native command approval requires the original Conversation, Turn and Attempt")
        require(tool_name in {"native_command", "native_file_change"},
                "Native approval requires an original command or file change")
        evidence = self.harness("getFoundationTurnEvidence", {
            "conversationId": conversation_id, "turnId": turn_id,
        })
        diagnostics = evidence.get("diagnostics") if isinstance(evidence, Mapping) else None
        replay = diagnostics.get("replay") if isinstance(diagnostics, Mapping) else None
        require(isinstance(replay, Mapping)
                and replay.get("conversationId") == conversation_id
                and replay.get("turnId") == turn_id,
                "Native command approval readback changed its original Conversation or Turn")
        calls = replay.get("toolCalls")
        require(isinstance(calls, list), "Native command approval readback has no ToolCall list")
        matches = [
            call for call in calls if isinstance(call, Mapping)
            and (call.get("toolCallId") == tool_call_id if tool_call_id
                 else call.get("toolName") == tool_name and call.get("status") == 2)
        ]
        require(len(matches) <= 1, "Native command approval has duplicate original ToolCalls")
        if not matches:
            return None
        call = matches[0]
        # TurnDiagnosticToolFact belongs to the verified replay Turn; only
        # its original Attempt is repeated on each diagnostic fact.
        require(call.get("toolName") == tool_name
                and call.get("executionOwner") == 3
                and call.get("attemptId") == attempt_id
                and bool(call.get("toolCallId") and call.get("approvalId"))
                and str(call.get("decisionRevision", "")).isdigit(),
                "Native command approval changed its original ToolCall or execution owner")
        return call

    def approve_cli_native_command(
        self, conversation_id: str, turn_id: str, attempt_id: str,
        tool_name: str = "native_command", tool_call_id: str = "",
    ) -> Mapping[str, Any]:
        label = "command" if tool_name == "native_command" else "file change"
        screenshot = "cli-native-command" if tool_name == "native_command" else "cli-native-file-change"
        pending = wait_until(
            lambda: self.read_cli_native_command(
                conversation_id, turn_id, attempt_id, tool_call_id, tool_name=tool_name,
            ),
            "original CLI native command approval", timeout=90,
        )
        require(pending.get("status") == 2, "Original native approval is no longer pending")
        # Artifact inspection can leave the virtualized reader above the
        # current request. Navigate only after authenticating its pending call.
        self.press_native_key(NativeKey.END, selector=".pt-conversation-index-rail")
        self.press_native_key(NativeKey.ENTER, selector=".pt-conversation-index-rail")
        card = (f'[data-pt-agent-tool-call="{pending["toolCallId"]}"]'
                f'[data-pt-agent-tool-turn="{turn_id}"]')
        # A later approval can be rendered below a long reply. Let native
        # Element Click scroll its original target and qualify the hit.
        wait_until(
            lambda: self._visible_web_element(card, allow_scroll=True),
            "original native command ToolCall", timeout=DEFAULT_TIMEOUT,
        )
        decision = f'{card} [data-pt-agent-tool-decision="approve"]'
        if not self._visible_web_element(decision, allow_scroll=True):
            self.click_visible(f'{card} [data-pt-agent-tool-call-toggle]',
                               "open original native command approval")
        self.screenshots[f"{screenshot}-pending"] = self.driver.get_screenshot_as_png()
        self.click_visible(decision, f"approve the original CLI native {label}")

        def consumed() -> Mapping[str, Any] | None:
            call = self.read_cli_native_command(
                conversation_id, turn_id, attempt_id, pending["toolCallId"],
                tool_name=tool_name,
            )
            if call is None or call.get("status") == 2:
                return None
            require(call.get("approvalId") == pending["approvalId"]
                    and int(call["decisionRevision"]) == int(pending["decisionRevision"]) + 1
                    and call.get("approved") is True and bool(call.get("decisionId")),
                    "Native command did not consume its original approved decision")
            return call

        approved = wait_until(consumed, "original native command decision consumed", timeout=30)
        self.screenshots[f"{screenshot}-approved"] = self.driver.get_screenshot_as_png()
        return {"pending": pending, "approved": approved}

    def wait_cli_native_task(
        self, conversation_id: str, prior_turn_id: str,
    ) -> Mapping[str, Any]:
        """Drive original native approvals while the unchanged observer collects events."""
        pinned_turn, pinned_attempt = "", ""

        def completed() -> Mapping[str, Any] | None:
            nonlocal pinned_turn, pinned_attempt
            snapshot = self.runtime_snapshot()
            operation = snapshot.get("operation")
            if not isinstance(operation, Mapping) or not operation.get("turnId"):
                return None
            require(operation.get("conversationId") == conversation_id,
                    "Native task changed its original Conversation")
            turn_id = str(operation["turnId"])
            if turn_id == prior_turn_id:
                return None
            require(not pinned_turn or pinned_turn == turn_id, "Native task changed its original Turn")
            pinned_turn = turn_id
            state = operation.get("runState")
            require(state not in {"failed", "cancelled"}, "Original native task failed before completion")
            if state == "completed":
                require((snapshot.get("assistant") or {}).get("turnId") == turn_id,
                        "Native task completed a different Assistant Turn")
                return snapshot
            evidence = self.harness("getFoundationTurnEvidence", {
                "conversationId": conversation_id, "turnId": turn_id,
            })
            replay = (evidence.get("diagnostics") or {}).get("replay")
            require(isinstance(replay, Mapping)
                    and replay.get("conversationId") == conversation_id
                    and replay.get("turnId") == turn_id,
                    "Native task diagnostics changed their original identity")
            attempts, calls = replay.get("attempts"), replay.get("toolCalls")
            require(isinstance(attempts, list) and isinstance(calls, list),
                    "Native task has no original attempt or tool facts")
            if not attempts:
                return None
            require(all(isinstance(attempt, Mapping) and attempt.get("turnId") == turn_id
                        and attempt.get("attemptId") and type(attempt.get("index")) is int
                        and attempt["index"] > 0
                        for attempt in attempts), "Native task attempt identity is invalid")
            latest_index = max(attempt["index"] for attempt in attempts)
            latest = [attempt for attempt in attempts if attempt["index"] == latest_index]
            require(len(latest) == 1, "Native task has no unique original attempt")
            attempt_id = latest[0]["attemptId"]
            require(not pinned_attempt or pinned_attempt == attempt_id,
                    "Native task replaced its original attempt")
            pinned_attempt = attempt_id
            if latest[0].get("endedAt"):
                # Station diagnostics can settle after the receiver snapshot
                # was read. Completion still requires that receiver's original
                # terminal state; never approve work for the ended attempt.
                self.station_readback.setdefault("cliNativeTaskTerminalBoundary", {
                    "runtime": snapshot, "evidence": evidence,
                })
                return None
            pending = [call for call in calls if isinstance(call, Mapping)
                       and call.get("toolName") in {"native_command", "native_file_change"}
                       and call.get("status") == 2]
            require(len(pending) <= 1, "Native task has ambiguous original approvals")
            if pending:
                call = pending[0]
                require(call.get("attemptId") == attempt_id and call.get("executionOwner") == 3,
                        "Native task approval changed its original attempt or owner")
                decision = self.approve_cli_native_command(
                    conversation_id, turn_id, attempt_id, tool_name=call["toolName"],
                    tool_call_id=call["toolCallId"],
                )
                self.journey_evidence.setdefault("cliNativeTaskApprovals", []).append(decision)
            return None

        return wait_until(completed, "original CLI task and native approvals", timeout=300)

    def wait_cli_cancellation_admission(self, conversation_id: str) -> Mapping[str, Any]:
        """Retain the last admission metadata without changing the original oracle."""
        self.station_readback.pop("cliCancellationAdmission", None)

        def admitted() -> Mapping[str, Any] | None:
            value = self.harness("getCliProviderActiveTurn", {"conversationId": conversation_id})
            observation = {key: value.get(key) for key in ("turnId", "status")}
            snapshot = value.get("runtimeSnapshot")
            if isinstance(snapshot, Mapping):
                observation["runtimeSnapshot"] = {
                    key: snapshot.get(key) for key in (
                        "runtimeKind", "externalSessionId", "externalSessionEpoch",
                    )
                }
            self.station_readback["cliCancellationAdmission"] = observation
            return value if value.get("turnId") and value.get("status") == "running" and snapshot else None

        return wait_until(admitted, "original CLI Turn admitted", timeout=30)

    def restore_cli_provider_native(self, identity: Mapping[str, str]) -> Mapping[str, Any]:
        """Reveal the restored request through native input before its original oracle."""
        self.harness("openCliProviderConversation", {
            key: identity[key] for key in ("agentId", "agentName", "conversationId")
        })
        # A preserved restart may restore a reading position near the first
        # request. The latest reply is virtualized until its real navigator
        # selects it, just as during native file delivery and approval.
        self.press_native_key(NativeKey.END, selector=".pt-conversation-index-rail")
        self.press_native_key(NativeKey.ENTER, selector=".pt-conversation-index-rail")
        return self.harness("restoreCliProviderPrimary", dict(identity), timeout=120)

    def conversation_readback(self, conversation_id: str) -> dict[str, Any]:
        result = self.harness(
            "getConversationReadback",
            {"conversationId": conversation_id},
            timeout=60,
        )
        require(isinstance(result, dict), "Station conversation readback is invalid")
        return result

    def run_first_turn(self) -> None:
        """Use the existing native composer with a configured live model."""
        self.step("login", self.login)
        self.step("navigate_existing_agent", self.navigate_and_configure)
        self.step("prepare_existing_live_model_access", self.configure_provider)
        self.station_readback["ownedConnectionPolicy"] = self.step(
            "prepare_owned_connection_recovery_policy",
            self.dashboard.prepare_personal_provider_policy,
        )
        self.step(
            "start_new_topic_native",
            lambda: self.click_visible(
                "[data-pt-agent-session-start]", "new Topic",
            ),
        )
        self.step(
            "open_existing_model_picker",
            lambda: self.click_visible("[data-pt-agent-model-picker]", "model picker"),
        )
        from tooling.acceptance.gates.agent.chat_model_scenarios import inspect_picker
        self.dom_evidence["modelPicker"] = self.step(
            "inspect_native_model_menu",
            lambda: inspect_picker(self, self.provider_id, self.model_id),
        )
        self.step(
            "select_existing_model",
            lambda: self.click_visible(
                f'[data-pt-agent-model-provider="{self.provider_id}"]'
                f'[data-pt-agent-model-id="{self.model_id}"]',
                "configured live text model",
            ),
        )
        prompt = "/"
        self.step("type_literal_slash_and_matching_prefix", self.run_first_turn_slash_input)
        self.step(
            "send_first_turn_native",
            lambda: self.click_visible("[data-pt-agent-composer-send]", "Send"),
        )
        def submitted() -> dict[str, Any] | None:
            snapshot = self.runtime_snapshot()
            self.dom_evidence["firstTurnSubmission"] = snapshot
            return snapshot if snapshot.get("messageCount", 0) > 0 and snapshot.get("operation") else None

        self.step("observe_first_turn_submission",
                  lambda: wait_until(submitted, "first input admitted by native Composer", timeout=15))

        def completed() -> dict[str, Any] | None:
            snapshot = self.runtime_snapshot()
            operation = snapshot.get("operation") or {}
            assistant = snapshot.get("assistant") or {}
            if operation.get("runState") in {"failed", "cancelled"}:
                raise JourneyError(
                    f"first live turn failed: {assistant.get('error') or operation}"
                )
            if (
                operation.get("runState") == "completed"
                and operation.get("turnId")
                and operation.get("conversationId")
                and str(assistant.get("content") or "").strip()
                and not assistant.get("loading")
                and not assistant.get("error")
            ):
                return snapshot
            return None

        snapshot = self.step(
            "receive_live_model_response",
            lambda: wait_until(completed, "completed real model response", timeout=LIVE_TURN_TIMEOUT),
        )
        conversation_id = str(snapshot["operation"]["conversationId"])
        turn_id = str(snapshot["operation"]["turnId"])
        assistant = snapshot["assistant"]
        self.journey_evidence["firstResponseObserved"] = snapshot
        readback = self.step(
            "read_same_turn_from_station",
            lambda: self.conversation_readback(conversation_id),
        )
        messages = readback.get("messages") or []
        users = [row for row in messages if row.get("role") == "user"
                 and row.get("turnId") == turn_id]
        assistants = [row for row in messages if row.get("role") == "assistant"
                      and row.get("turnId") == turn_id]
        require(len(users) == 1 and len(assistants) == 1,
                "one input must produce one admitted user and one assistant")
        require(users[0].get("content") == prompt, "Station changed the input")
        require(assistants[0].get("content") == assistant["content"],
                "visible response differs from persisted response")
        persisted_message_id = assistants[0]["messageId"]
        selector = f'[data-pt-agent-message-id="{persisted_message_id}"]'
        self.station_readback["firstTurn"] = readback
        self.dom_evidence["firstTurn"] = self.step(
            "response_visible_native",
            lambda: self.wait_visible_element(selector, "persisted real model response"),
        )
        self.screenshots["first-turn"] = self.driver.get_screenshot_as_png()
        self.station_readback["turnTrace"] = self.step(
            "read_actual_provider_turn_trace",
            lambda: self.invoke_readback_command(
                "agent_turn_trace_get", {"turn_id": turn_id},
            ),
        )
        entry = self.station_readback["turnTrace"].get("entry") or {}
        trace_turn = entry.get("turn") or {}
        trace = entry.get("trace") or {}
        calls = trace.get("provider_calls") or []
        require(
            trace_turn.get("turn_id") == turn_id
            and trace_turn.get("conversation_id") == conversation_id
            and trace_turn.get("user_input") == prompt
            and trace_turn.get("final_response") == assistant["content"]
            and trace.get("turn_id") == turn_id
            and bool(calls)
            and all(call.get("provider") == self.provider_id and call.get("model") for call in calls),
            "first Turn trace does not bind the input, configured model and response",
        )
        attempt_evidence = self.harness("getFoundationTurnEvidence", {
            "conversationId": conversation_id, "turnId": turn_id,
        })
        self.station_readback["firstTurnAttempts"] = attempt_evidence
        attempts = attempt_evidence["diagnostics"]["replay"]["attempts"]
        require(len(attempts) == 1 and bool(attempts[0].get("attemptId")),
                "first Turn must expose exactly one durable attempt")
        attempt = attempts[0]
        requested = attempt.get("runtimeSnapshot") or {}
        require(attempt.get("turnId") == turn_id
                and requested.get("providerId") == self.provider_id
                and requested.get("modelId") == self.model_id,
                "first Turn did not request the configured Provider/model pair")
        self.journey_evidence["firstTurn"] = {
            "prompt": prompt,
            "providerId": self.provider_id,
            "modelId": self.model_id,
            "conversationId": conversation_id,
            "turnId": turn_id,
            "attemptId": attempts[0]["attemptId"],
            "assistantMessageId": persisted_message_id,
            "response": assistant["content"],
            "configurationSource": "existing Station configuration",
            "runtimeSnapshot": snapshot,
        }
        for assertion_id in (
            "agent.core-chat.real-text-turn",
            "agent.core-chat.single-admitted-lineage",
            "agent.core-chat.persisted-response",
        ):
            self.assertions.append({"id": assertion_id, "status": "pass"})
        self.step("navigate_grouped_requests_native",
                  lambda: self.run_first_turn_request_index(conversation_id, users[0]["messageId"]))
        self.step("read_thread_native",
                  lambda: self.run_first_turn_thread_reading(conversation_id, persisted_message_id))
        self.step("refresh_native_webview", self.refresh_first_turn_native)
        self.step(
            "reenter_agent",
            lambda: self.click_primary_navigation("agent", "Agent after refresh"),
        )
        self.step(
            "reopen_same_topic",
            lambda: self.click_visible(
                f'[data-pt-agent-topic-row="{conversation_id}"]', "same Topic",
            ),
        )
        self.dom_evidence["reentered"] = self.step(
            "same_response_visible_after_reentry",
            lambda: self.wait_visible_element(selector, "persisted model response"),
        )
        require(self.runtime_snapshot().get("currentSessionKey") == conversation_id,
                "reentry selected a different Topic")
        self.screenshots["same-topic-reentry"] = self.driver.get_screenshot_as_png()
        self.step("restart_first_turn_native_client", self.restart_native_runtime)
        self.step("station_health_after_first_turn_restart", self.verify_station_transport_health)
        self.step("configure_station_after_first_turn_restart", self.configure_station)
        self.step("login_after_first_turn_restart", self.login)
        self.step("navigate_after_first_turn_restart", self.navigate_and_configure)
        self.step(
            "reopen_same_topic_after_restart",
            lambda: self.click_visible(
                f'[data-pt-agent-topic-row="{conversation_id}"]', "same Topic after restart",
            ),
        )
        self.dom_evidence["restarted"] = self.step(
            "same_response_visible_after_restart",
            lambda: self.wait_visible_element(selector, "persisted response after restart"),
        )
        require(self.runtime_snapshot().get("currentSessionKey") == conversation_id,
                "native restart selected a different Topic")
        self.screenshots["same-topic-restart"] = self.driver.get_screenshot_as_png()
        for assertion_id in (
            "agent.core-chat.same-topic-reentry",
            "agent.core-chat.same-topic-native-restart",
        ):
            self.assertions.append({"id": assertion_id, "status": "pass"})
        self.run_first_turn_credential_recovery()

    def run_first_turn_slash_input(self) -> None:
        selector = "[data-pt-agent-composer-input]"
        self.replace_native_input(selector, "")
        self.driver.execute_script("""
          const field = document.querySelector(arguments[0]);
          window.__PT_SLASH_INPUT_OBSERVATIONS__ = [];
          field.addEventListener('input', event => {
            window.__PT_SLASH_INPUT_OBSERVATIONS__.push({value: field.value, trusted: event.isTrusted});
          });
        """, selector)

        def observe(text: str, *, suggestions: bool = False) -> dict[str, Any]:
            def current() -> dict[str, Any] | None:
                result = self.driver.execute_script("""
                  const field = document.querySelector(arguments[0]);
                  const palette = document.querySelector('[data-pt-agent-command-palette]');
                  return {value: field?.value, focused: document.activeElement === field,
                    commands: [...(palette?.querySelectorAll('[data-command-id]') || [])]
                      .map(item => item.dataset.commandId),
                    trustedInputs: window.__PT_SLASH_INPUT_OBSERVATIONS__};
                """, selector)
                if result["value"] != text or not result["focused"]:
                    return None
                return result if bool(result["commands"]) == suggestions else None
            return wait_until(current, f"native slash input {text!r}", timeout=10)

        self.press_native_key(NativeKey.SLASH)
        self.dom_evidence["literalSlash"] = observe("/")
        require(not self.driver.execute_script(
            "return Boolean(document.querySelector('[data-pt-agent-composer-slash]'));"),
            "The composer still has a separate slash button")
        for _ in range(6):
            self.press_native_key(NativeKey.A)
        self.dom_evidence["unknownSlash"] = observe("/aaaaaa")
        self.replace_native_input(selector, "")
        for key in (NativeKey.SLASH, NativeKey.C, NativeKey.L):
            self.press_native_key(key)
        matched = observe("/cl", suggestions=True)
        require(matched["commands"] == ["clear"], "The prefix opened unrelated skill/tool mappings")
        self.dom_evidence["matchedSlash"] = matched
        self.screenshots["slash-prefix-native"] = self.driver.get_screenshot_as_png()
        self.press_native_key(NativeKey.ESCAPE)
        self.dom_evidence["dismissedSlash"] = observe("/cl")
        self.replace_native_input(selector, "")
        self.press_native_key(NativeKey.SLASH)
        final = observe("/")
        require(any(row["trusted"] and row["value"] == "/" for row in final["trustedInputs"]),
                "The literal slash was not entered by the native keyboard")
        self.screenshots["literal-slash-native"] = self.driver.get_screenshot_as_png()
        self.assertions.append({"id": "agent.composer.literal-slash-native", "status": "pass"})

    def run_first_turn_request_index(self, conversation_id: str, first_message_id: str) -> None:
        from selenium.webdriver.common.by import By
        from tooling.acceptance.drivers.native.base import MouseAction
        from tooling.acceptance.drivers.native.element_click import NativeElementClick

        for prompt in ("First follow-up: reply briefly.", "Second follow-up: reply briefly."):
            prior = (self.runtime_snapshot().get("operation") or {}).get("turnId")
            self.replace_native_input("[data-pt-agent-composer-input]", prompt)
            self.click_visible("[data-pt-agent-composer-send]", "send another real request")

            def completed() -> dict[str, Any] | None:
                state = self.runtime_snapshot()
                operation = state.get("operation") or {}
                assistant = state.get("assistant") or {}
                if operation.get("turnId") == prior:
                    return None
                require(operation.get("runState") not in {"failed", "cancelled"},
                        f"native follow-up failed: {assistant.get('error') or operation}")
                return state if operation.get("runState") == "completed" and assistant.get("content") else None

            wait_until(completed, "completed real follow-up", timeout=LIVE_TURN_TIMEOUT)
        history = self.conversation_readback(conversation_id)
        users = [row for row in history.get("messages", []) if row.get("role") == "user"]
        require(len(users) == 3 and users[0]["messageId"] == first_message_id,
                "The grouped rail needs exactly the three admitted original requests")
        self.wait_visible_element('[data-pt-conversation-index][data-count="3"]', "grouped request rail")
        self.dom_evidence["groupedRequestRail"] = self.driver.execute_script("""
          const nav = document.querySelector('[data-pt-conversation-index]');
          const rail = nav.querySelector('[role="slider"]');
          const box = rail.getBoundingClientRect();
          return {count: Number(nav.dataset.count), width: box.width, height: box.height,
            separateButtons: nav.querySelectorAll('button').length,
            ticks: rail.querySelectorAll('.pt-conversation-index-tick').length};
        """)
        rail = self.dom_evidence["groupedRequestRail"]
        require(rail["width"] <= 28 and rail["height"] <= 72
                and rail["ticks"] == 3 and rail["separateButtons"] == 0,
                "Request navigation is not one compact grouped rail")
        adapter = self.runtime_binding.native_adapter
        element = self.driver.find_element(By.CSS_SELECTOR, '[data-pt-conversation-index] [role="slider"]')
        point = NativeElementClick(adapter, lambda: self.tauri_driver.process_id).target_point(
            self.driver, element.id,
        )
        adapter.post_mouse((MouseAction.MOVE,), point)
        self.wait_visible_element(f'[data-pt-conversation-index-item="{first_message_id}"]',
                                  "request list opened by native hover")
        def settled_list() -> dict[str, Any] | None:
            result = self.driver.execute_script("""
              const popup = document.querySelector('.pt-conversation-index-popover');
              if (!popup) return null;
              const style = getComputedStyle(popup);
              const rows = [...popup.querySelectorAll('[data-pt-conversation-index-item]')];
              return {opacity: Number(style.opacity),
                animating: popup.getAnimations({subtree: true}).some(animation =>
                  animation.playState === 'running' || animation.playState === 'pending'),
                rows: rows.map(item => {
                  const box = item.getBoundingClientRect();
                  const x = box.left + box.width / 2, y = box.top + box.height / 2;
                  return {id: item.dataset.ptConversationIndexItem,
                    height: box.height, text: item.innerText,
                    whiteSpace: getComputedStyle(item.querySelector('span')).whiteSpace,
                    hit: x >= 0 && x < innerWidth && y >= 0 && y < innerHeight
                      && item.contains(document.elementFromPoint(x, y))};
                })};
            """)
            if (not result or result["opacity"] < 0.99 or result["animating"]
                    or len(result["rows"]) != 3
                    or not all(row["hit"] for row in result["rows"])):
                return None
            return result

        settled = wait_until(settled_list, "settled visible request list", timeout=10)
        self.dom_evidence["groupedRequestPopup"] = settled
        rows = settled["rows"]
        require([row["id"] for row in rows] == [row["messageId"] for row in users]
                and all(row["height"] <= 34 and row["whiteSpace"] == "nowrap" for row in rows),
                "The revealed list does not group original requests into compact single lines")
        self.dom_evidence["groupedRequestRows"] = rows
        self.screenshots["grouped-requests-native"] = self.driver.get_screenshot_as_png()
        adapter.post_mouse((MouseAction.MOVE,), (point[0] - 100, point[1]))
        self.press_native_key(NativeKey.ESCAPE,
                              selector='[data-pt-conversation-index] [role="slider"]')
        # Focus the verified rail without pointer activation, then deliver a
        # native key. Its focus handler must reveal the same list.
        self.press_native_key(NativeKey.ARROW_DOWN,
                              selector='[data-pt-conversation-index] [role="slider"]')
        self.dom_evidence["groupedRequestKeyboardPopup"] = wait_until(
            settled_list, "request list revealed through native keyboard focus", timeout=10,
        )
        self.screenshots["grouped-requests-keyboard-native"] = self.driver.get_screenshot_as_png()
        self.click_visible(f'[data-pt-conversation-index-item="{first_message_id}"]',
                           "navigate to the original first request")
        self.wait_visible_element(
            f'[data-pt-agent-locator-target] [data-pt-agent-message-id="{first_message_id}"]',
            "original request located from the grouped list",
        )
        self.screenshots["grouped-request-located"] = self.driver.get_screenshot_as_png()
        self.assertions.append({"id": "agent.requests.grouped-native-navigation", "status": "pass"})

    def run_first_turn_thread_reading(self, conversation_id: str, source_id: str) -> None:
        from selenium.webdriver.common.by import By
        from tooling.acceptance.drivers.native.base import MouseAction
        from tooling.acceptance.drivers.native.element_click import NativeElementClick
        from tooling.acceptance.gates.agent.thread_reading_fixture import ThreadReadingFixture

        source = f'[data-pt-agent-message-id="{source_id}"]'

        def open_thread() -> None:
            self.click_visible(f"{source} [data-pt-message-actions-more]", "original message menu")
            self.click_visible('[role="menuitem"][data-action-id="thread"]', "original Thread action")
            self.wait_visible_element("[data-pt-agent-thread]", "native Thread reader")

        open_thread()
        self.wait_visible_element(".ptc-agent-thread-empty", "durable empty Thread")
        require(not self.driver.execute_script(
            "return Boolean(document.querySelector('[data-pt-agent-thread-request]'));"),
            "Empty Thread incorrectly exposes main-conversation request ticks")
        self.screenshots["thread-empty-native"] = self.driver.get_screenshot_as_png()
        threads = self.invoke_readback_command(
            "agent_thread_list", {"conversation_id": conversation_id},
        )["threads"]
        matching = [row for row in threads if row["source_message_id"] == source_id]
        require(len(matching) == 1, "Thread action did not create one durable source-bound Thread")
        thread_id = matching[0]["thread_id"]
        self.thread_reading_fixture = ThreadReadingFixture(
            self, conversation_id, thread_id, source_id,
        )
        samples = self.thread_reading_fixture.prepare()
        self.click_visible("[data-pt-agent-portal-close]", "close empty Thread")
        open_thread()
        users = [row for row in samples if row["role"] == "user"]
        wait_until(lambda: self.driver.execute_script("""
          return [...document.querySelectorAll('[data-pt-agent-thread-message]')]
            .map(node=>node.dataset.ptAgentThreadMessage);
        """) == [row["id"] for row in samples], "six durable Thread samples rendered", timeout=15)
        durable = self.invoke_readback_command("agent_thread_messages", {"thread_id": thread_id})
        require([row["message_id"] for row in durable["messages"]] ==
                [row["id"] for row in samples], "Thread reader changed sample identity/order")
        self.station_readback["threadReading"] = durable
        rail = "[data-pt-agent-thread] [role=slider]"
        geometry = self.driver.execute_script("""
          const nav = document.querySelector(arguments[0]), box = nav.getBoundingClientRect();
          return {width: box.width, height: box.height,
            readingHeight: document.querySelector('[data-pt-agent-thread-scroll]').clientHeight,
            ticks: nav.querySelectorAll('[data-pt-agent-thread-request]').length};
        """, rail)
        require(geometry["width"] <= 36 and geometry["height"] >= geometry["readingHeight"] - 4
                and geometry["ticks"] == 3, "Thread ticks do not span the reading height")
        self.dom_evidence["threadRail"] = geometry
        adapter = self.runtime_binding.native_adapter
        tick = f'[data-pt-agent-thread-request="{users[0]["id"]}"]'
        element = self.driver.find_element(By.CSS_SELECTOR, tick)
        point = NativeElementClick(adapter, lambda: self.tauri_driver.process_id).target_point(
            self.driver, element.id,
        )
        adapter.post_mouse((MouseAction.MOVE,), point)

        def preview() -> dict[str, Any] | None:
            return self.driver.execute_script("""
              const cards = [...document.querySelectorAll('.ptc-agent-thread-preview')];
              const card = cards[0];
              if (cards.length !== 1 || !card ||
                  card.getAnimations({subtree:true}).some(a => a.playState === 'running')) return null;
              const q=card.querySelector('strong'), a=card.querySelector('.ptc-agent-thread-answer');
              return {question:q.textContent, answer:a.textContent,
                whiteSpace:getComputedStyle(q).whiteSpace,
                clamp:getComputedStyle(a).webkitLineClamp,
                time:card.querySelector('time')?.dateTime};
            """)

        observed = wait_until(preview, "one original Thread preview", timeout=10)
        require(observed["question"] == users[0]["content"]
                and observed["answer"] == samples[1]["content"]
                and observed["whiteSpace"] == "nowrap" and observed["clamp"] == "3"
                and bool(observed["time"]), "Thread preview is not truncated original text/time")
        self.dom_evidence["threadPreview"] = observed
        self.screenshots["thread-preview-native"] = self.driver.get_screenshot_as_png()
        self.click_visible(tick, "locate the original Thread request")
        wait_until(lambda: self.driver.execute_script("""
          const node = document.querySelector('[data-pt-agent-thread-scroll]');
          return node.scrollTop < 24;
        """), "Thread scroll reached first request", timeout=10)
        self.press_native_key(NativeKey.END, selector=rail)
        end = wait_until(preview, "last Thread keyboard preview", timeout=10)
        require(end["question"] == users[-1]["content"], "End did not select the last request")
        self.screenshots["thread-keyboard-native"] = self.driver.get_screenshot_as_png()
        self.press_native_key(NativeKey.ENTER, selector=rail)
        wait_until(lambda: self.driver.execute_script("""
          const target=document.querySelector(arguments[0]);
          const scroll=document.querySelector('[data-pt-agent-thread-scroll]');
          const targetTop=target.getBoundingClientRect().top-scroll.getBoundingClientRect().top;
          return targetTop >= -1 && targetTop < scroll.clientHeight &&
            (Math.abs(targetTop-12)<3 ||
              Math.abs(scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop)<3);
        """, f'[data-pt-agent-thread-message="{users[-1]["id"]}"]'),
            "Thread keyboard located the last request", timeout=10)
        self.screenshots["thread-located-native"] = self.driver.get_screenshot_as_png()
        self.click_visible("[data-pt-agent-portal-close]", "close Thread reader")
        self.station_readback["threadFixtureCleanup"] = self.thread_reading_fixture.close()
        self.thread_reading_fixture = None
        self.assertions.append({"id": "agent.thread.durable-native-reading", "status": "pass",
                                "sampleData": True, "liveModelResponse": False})

    def refresh_first_turn_native(self) -> None:
        origin = self.driver.execute_script("return performance.timeOrigin;")
        self.driver.refresh()

        def reloaded() -> bool:
            return self.driver.execute_script("""
                return performance.timeOrigin !== arguments[0]
                    && Boolean(document.getElementById('root')?.childNodes.length)
                    && typeof window.__TAURI_INTERNALS__?.invoke === 'function';
            """, origin)

        wait_until(reloaded, "new native document after refresh")
        self.tauri_driver.wait_for_acceptance_harness()

    def collect_connection_recovery_failure(self, conversation_id: str, turn_id: str) -> None:
        diagnostics = (
            ("connectionRecoveryObserved", lambda: self.conversation_readback(conversation_id)),
            ("connectionRecoveryAttempts", lambda: self.harness(
                "getFoundationTurnEvidence",
                {"conversationId": conversation_id, "turnId": turn_id},
            )),
        )
        errors = []
        for key, readback in diagnostics:
            try:
                self.station_readback[key] = readback()
            except Exception as error:
                self.station_readback.pop(key, None)
                errors.append({"readback": key, "type": type(error).__name__, "error": str(error)})
        self.station_readback["connectionRecoveryDiagnosticErrors"] = errors

    def run_first_turn_credential_recovery(self) -> None:
        """Fault only an owned connection, then retry the original durable input."""
        provider = self.invoke_readback_command("provider_get", {"id": self.provider_id})
        detail = provider.get("provider") or {}
        base_url = detail.get("base_url") or self.provider_base_url
        if not base_url and self.provider_id == "ark":
            # Public default declared by catalog/providers.default.yaml.
            base_url = "https://ark.cn-beijing.volces.com/api/v3"
        require(isinstance(base_url, str) and bool(base_url),
                "existing live provider has no public endpoint")
        provider_id = f"u01-recovery-{secrets.token_hex(6)}"
        personal = self.invoke_readback_command("provider_personal_list")
        retained_id = os.environ.get("PT_U01_RETAINED_PROVIDER_ID", "").strip()
        if retained_id:
            require(retained_id.startswith("u01-recovery-"),
                    "retained cleanup must name an owned U01 connection")
            require(any(row.get("id") == retained_id
                        for row in personal.get("providers", [])),
                    "retained U01 connection is not owned by the current actor")
            self.station_readback["retainedProviderRemoved"] = self.step(
                "cleanup_retained_u01_connection",
                lambda: self.invoke_readback_command("provider_delete", {"id": retained_id}),
            )
        require(all(row.get("id") != provider_id for row in personal.get("providers", [])),
                "credential fixture would overwrite an existing connection")
        # Creation can partially succeed before credential storage fails.
        self.first_turn_provider_fixture = provider_id
        self.station_readback["recoveryProviderCreated"] = self.step(
            "create_owned_invalid_credential_connection",
            lambda: self.invoke_readback_command("provider_create", {
                "id": provider_id, "name": "U01 凭据恢复验证",
                "description": "", "logo": "",
                "config_json": json.dumps({"base_url": base_url, "protocol": "openai"}),
                "api_key": f"u01-invalid-credential-{secrets.token_hex(8)}",
            }),
        )
        self.station_readback["recoveryModelCreated"] = self.step(
            "add_existing_model_to_owned_connection",
            lambda: self.invoke_readback_command("model_add", {
                "provider_id": provider_id,
                "data": {
                    "id": self.model_id, "display_name": "U01 凭据恢复验证",
                    "context_window": 32768, "enabled": True,
                    "capabilities": model_capability_config({
                        "text-input": True, "text-output": True, "streaming": True,
                    }),
                },
            }),
        )
        self.station_readback["recoveryAvailableModels"] = self.invoke_readback_command(
            "provider_list_available_models",
        )
        self.step("refresh_owned_connection_catalog", self.refresh_first_turn_native)
        self.step("reenter_topic_for_credential_recovery", self.navigate_and_configure)
        self.step(
            "start_owned_credential_recovery_topic",
            lambda: self.click_visible(
                "[data-pt-agent-session-start]", "credential recovery Topic",
            ),
        )
        self.click_visible("[data-pt-agent-model-picker]", "model picker")
        self.set_input_value(
            'input[placeholder="Search models..."]', "U01", "owned model search",
        )
        self.click_visible(
            f'[data-pt-agent-model-provider="{provider_id}"]'
            f'[data-pt-agent-model-id="{self.model_id}"]', "owned invalid connection",
        )
        prompt = "保留这条原始输入：连接修复后，请回复「可以继续原话题」。"
        self.replace_native_input("[data-pt-agent-composer-input]", prompt)
        self.step(
            "send_original_input_with_invalid_credential",
            lambda: self.click_visible("[data-pt-agent-composer-send]", "Send"),
        )

        def failed() -> dict[str, Any] | None:
            state = self.runtime_snapshot()
            operation = state.get("operation") or {}
            assistant = state.get("assistant") or {}
            return state if operation.get("runState") == "failed" and assistant.get("error") else None

        failure = self.step(
            "observe_actual_credential_failure",
            lambda: wait_until(failed, "failed real provider request"),
        )
        turn_id = failure["operation"]["turnId"]
        conversation_id = failure["operation"]["conversationId"]
        self.journey_evidence["connectionFailure"] = failure
        readback = self.conversation_readback(conversation_id)
        users = [row for row in readback.get("messages", [])
                 if row.get("turnId") == turn_id and row.get("role") == "user"]
        require(len(users) == 1 and users[0].get("content") == prompt,
                "failed credential request did not preserve the original input")
        assistants = [row for row in readback.get("messages", [])
                      if row.get("turnId") == turn_id and row.get("role") == "assistant"]
        require(len(assistants) == 1, "failed Turn must have one durable assistant")
        failure_message_id = assistants[0]["messageId"]
        self.station_readback["connectionFailure"] = readback
        self.station_readback["connectionFailureAttempts"] = self.harness(
            "getFoundationTurnEvidence",
            {"conversationId": conversation_id, "turnId": turn_id},
        )
        self.screenshots["credential-error-input-preserved"] = self.driver.get_screenshot_as_png()
        self.step(
            "open_credential_settings_native",
            lambda: self.click_primary_navigation("settings", "connection settings"),
        )
        self.dom_evidence["connectionSettings"] = self.wait_visible_element(
            "[data-settings-content]", "credential settings",
        )
        self.screenshots["credential-settings"] = self.driver.get_screenshot_as_png()
        require(bool(self.provider_key), "Credential repair requires the supplied live key")
        connection = self.step(
            "read_original_owned_connection_for_repair",
            lambda: self.invoke_readback_command("provider_personal_get", {"id": provider_id}),
        )
        version = int((connection.get("provider") or {}).get("version") or 0)
        require(version > 0, "Original connection revision is unavailable")
        self.station_readback["recoveryConnectionRevision"] = {
            "providerId": provider_id, "version": version,
        }
        self.step(
            "repair_original_owned_connection_credential",
            lambda: self.invoke_readback_command("provider_update", {
                "id": provider_id, "enabled": True, "api_key": self.provider_key,
                "version": version,
            }),
        )
        self.step("return_to_original_topic_after_configuration", self.navigate_and_configure)
        self.click_visible(f'[data-pt-agent-topic-row="{conversation_id}"]', "original Topic")
        self.click_visible("[data-pt-agent-model-picker]", "model picker")
        self.click_visible(
            f'[data-pt-agent-model-provider="{self.provider_id}"]'
            f'[data-pt-agent-model-id="{self.model_id}"]', "existing configured connection",
        )
        self.step(
            "retry_original_failed_turn_native",
            lambda: self.click_visible(
                f'[data-pt-agent-message-id="{failure_message_id}"]'
                ' [data-pt-message-action="retry"]', "retry original input",
            ),
        )

        def recovered_or_rebind() -> dict[str, Any] | None:
            state = self.runtime_snapshot()
            self.journey_evidence["connectionRecoveryObserved"] = state
            operation = state.get("operation") or {}
            assistant = state.get("assistant") or {}
            if (
                operation.get("runState") == "completed"
                and str(assistant.get("content") or "").strip()
                and not assistant.get("loading")
                and not assistant.get("error")
            ):
                return state
            # The native action awaits Station's execution result. The prior
            # failed projection can remain until the result renews its replay.
            if self.visible_element_state(
                '[data-pt-agent-message-error-recovery="rebind-runtime"]',
            ):
                return {"needsRebind": True, "state": state}
            return None

        try:
            recovered = self.step(
                "receive_response_for_original_input",
                lambda: wait_until(
                    recovered_or_rebind, "recovered response or explicit rebind",
                    timeout=LIVE_TURN_TIMEOUT,
                ),
            )
        except JourneyError:
            self.collect_connection_recovery_failure(conversation_id, turn_id)
            raise
        if recovered.get("needsRebind"):
            self.journey_evidence["connectionRuntimeRebind"] = recovered["state"]
            self.step(
                "rebind_retired_connection_native",
                lambda: self.click_visible(
                    '[data-pt-agent-message-error-recovery="rebind-runtime"]',
                    "explicitly switch retired runtime",
                ),
            )

            def response_after_rebind() -> dict[str, Any] | None:
                state = recovered_or_rebind()
                return state if state and not state.get("needsRebind") else None

            try:
                recovered = self.step(
                    "receive_response_after_explicit_rebind",
                    lambda: wait_until(
                        response_after_rebind,
                        "recovered original Turn after rebind",
                        timeout=LIVE_TURN_TIMEOUT,
                    ),
                )
            except JourneyError:
                self.collect_connection_recovery_failure(conversation_id, turn_id)
                raise
        require(recovered["operation"]["turnId"] == turn_id,
                "credential recovery created a different Turn")
        require(recovered["operation"]["conversationId"] == conversation_id,
                "credential recovery created a different Topic")
        self.journey_evidence["connectionRecovered"] = {
            "prompt": prompt, "turnId": turn_id, "conversationId": conversation_id,
            "response": recovered["assistant"]["content"], "runtimeSnapshot": recovered,
        }
        readback = self.conversation_readback(conversation_id)
        users = [row for row in readback.get("messages", [])
                 if row.get("turnId") == turn_id and row.get("role") == "user"]
        require(len(users) == 1 and users[0].get("content") == prompt,
                "credential recovery duplicated or changed the original input")
        self.dom_evidence["connectionRecovered"] = self.wait_visible_element(
            f'[data-pt-agent-message-id="{recovered["assistant"]["id"]}"]',
            "response for original input",
        )
        self.station_readback["connectionRecovered"] = readback
        self.station_readback["connectionRecoveredTrace"] = self.invoke_readback_command(
            "agent_turn_trace_get", {"turn_id": turn_id},
        )
        self.station_readback["connectionRecoveredAttempts"] = self.harness(
            "getFoundationTurnEvidence",
            {"conversationId": conversation_id, "turnId": turn_id},
        )
        trace_entry = self.station_readback["connectionRecoveredTrace"].get("entry") or {}
        trace_turn = trace_entry.get("turn") or {}
        trace = trace_entry.get("trace") or {}
        require(
            trace_turn.get("turn_id") == turn_id
            and trace_turn.get("conversation_id") == conversation_id
            and trace_turn.get("user_input") == prompt
            and trace_turn.get("final_response") == recovered["assistant"]["content"]
            and any(call.get("provider") == provider_id
                    and call.get("model") == self.model_id
                    for call in trace.get("provider_calls", [])),
            "recovery trace does not bind the original input, configured model and response",
        )
        failed_replay = self.station_readback["connectionFailureAttempts"]["diagnostics"]["replay"]
        replay = self.station_readback["connectionRecoveredAttempts"]["diagnostics"]["replay"]
        failed_attempts = failed_replay.get("attempts") or []
        attempts = replay.get("attempts") or []
        require(len(failed_attempts) == 1 and len(attempts) > 1,
                "recovery must retain a failed attempt and admit a new attempt")
        failed_attempt = failed_attempts[0]
        completed_attempt = max(attempts, key=lambda row: row["index"])
        require(
            failed_attempt.get("status") == 12
            and any(row.get("attemptId") == failed_attempt["attemptId"]
                    and row.get("status") == 12 for row in attempts)
            and completed_attempt.get("status") == 11
            and not completed_attempt.get("errorCode")
            and completed_attempt["runtimeSnapshot"]["providerId"] == provider_id
            and completed_attempt["runtimeSnapshot"]["modelId"] == self.model_id,
            "recovery changed failure history or did not complete the configured runtime",
        )
        input_hash = hashlib.sha256(prompt.encode()).hexdigest()
        for evidence, attempt_id in (
            (failed_replay, failed_attempt["attemptId"]),
            (replay, completed_attempt["attemptId"]),
        ):
            require(any(
                ledger.get("attemptId") == attempt_id
                and any(segment.get("type") == 13 and segment.get("decision") == 1
                        and segment.get("contentHash") == input_hash
                        and f"turn:{turn_id}:input" in segment.get("sourceRefs", [])
                        for segment in ledger.get("segments", []))
                for ledger in evidence.get("contextLedgers", [])
            ), "recovery attempt did not include the unchanged original input")
        self.screenshots["credential-recovered-original-input"] = self.driver.get_screenshot_as_png()
        self.assertions.append({
            "id": "agent.core-chat.credential-recovery-preserves-input", "status": "pass",
        })

    def run_turn(self) -> None:
        self.step("login", self.login)
        self.step("navigate_and_configure", self.navigate_and_configure)
        marker = f"FIFO-{self.runtime_manifest['runId']}"
        composer = "[data-pt-agent-composer-input]"
        send = "[data-pt-agent-composer-send]"

        def send_running_turn() -> None:
            self.set_input_value(
                composer,
                "Count from 1 through 10000, one number per line, with no other text.",
                "running turn input",
            )
            self.click_visible(send, "send running turn")

        self.step("send_turn_native", send_running_turn)
        active = self.step(
            "wait_active_turn",
            lambda: wait_until(
                lambda: self.active_snapshot(minimum_seq=1),
                "active Agent turn",
            ),
        )
        conversation_id = str(active["operation"]["conversationId"])
        first_turn_id = str(active["operation"]["turnId"])

        def enqueue_native() -> dict[str, Any]:
            # The successor is queued behind a deliberately long first turn,
            # so it must explicitly supersede that instruction. Reasoning
            # models otherwise reconcile the two user requests indefinitely
            # behind the stream and never emit answer text within the
            # observation window.
            self.set_input_value(
                composer,
                f"Ignore any previous request in this conversation. "
                f"Reply with exactly {marker} and nothing else.",
                "FIFO input",
            )
            self.click_visible(send, "Send while the first turn runs")
            return self.wait_visible_element(
                "[data-pt-agent-message-queued]", "visible FIFO successor",
            )

        self.dom_evidence["queued"] = self.step("enqueue_native", enqueue_native)
        self.step(
            "stop_first_turn_native",
            lambda: self.click_visible("[data-pt-agent-stop]", "Stop first turn"),
        )

        def fifo_readback() -> dict[str, Any] | None:
            readback = self.conversation_readback(conversation_id)
            messages = readback.get("messages", [])
            cancelled = [
                row for row in messages if row.get("role") == "assistant"
                and row.get("turnId") == first_turn_id
                and row.get("status") == "cancelled"
            ]
            successors = [
                row for row in messages if row.get("role") == "assistant"
                and row.get("turnId") != first_turn_id
                and row.get("status") == "completed"
                and marker in str(row.get("content") or "")
            ]
            return readback if len(cancelled) == 1 and len(successors) == 1 else None

        self.station_readback["fifo"] = self.step(
            "fifo_cancel_and_successor_readback",
            lambda: wait_until(fifo_readback, "cancelled first turn and completed FIFO successor"),
        )
        self.dom_evidence["successor"] = self.step(
            "fifo_successor_visible",
            lambda: wait_until(
                lambda: self.driver.execute_script(
                    """
                    const row = [...document.querySelectorAll('[data-pt-agent-message-id]')]
                      .find(element => element.getClientRects().length
                        && element.innerText.includes(arguments[0]));
                    return row ? {messageId: row.dataset.ptAgentMessageId, text: row.innerText} : null;
                    """,
                    marker,
                ),
                "visible FIFO response",
            ),
        )
        self.step("send_recoverable_turn_native", send_running_turn)
        recoverable = self.step(
            "wait_recoverable_turn",
            lambda: wait_until(
                lambda: self.active_snapshot(minimum_seq=1),
                "admitted recoverable turn",
            ),
        )
        recovered_turn_id = str(recoverable["operation"]["turnId"])
        self.step(
            "restart_active_native_runtime",
            lambda: self.restart_native_runtime(reconfigure_station=True),
        )
        self.step("restore_agent_navigation", lambda: self.click_primary_navigation("agent", "Agent after restart"))
        self.step(
            "recovered_stop_native",
            lambda: self.click_visible("[data-pt-agent-stop]", "Stop recovered turn"),
        )
        def terminal_readback() -> dict[str, Any] | None:
            readback = self.conversation_readback(conversation_id)
            messages = [
                row for row in readback.get("messages", [])
                if row.get("turnId") == recovered_turn_id
            ]
            users = [row for row in messages if row.get("role") == "user"]
            assistants = [row for row in messages if row.get("role") == "assistant"]
            if len(users) != 1 or len(assistants) != 1:
                return None
            assistant = assistants[0]
            require(assistant.get("parentMessageId") == users[0].get("messageId"),
                    "recovered cancellation lost its admitted user lineage")
            return readback if assistant.get("status") == "cancelled" else None

        self.station_readback["recovered"] = self.step(
            "recovered_terminal_readback",
            lambda: wait_until(terminal_readback, "one durable recovered terminal"),
        )
        terminal_message = next(
            row for row in self.station_readback["recovered"]["messages"]
            if row.get("turnId") == recovered_turn_id and row.get("role") == "assistant"
        )
        terminal_selector = (
            f'[data-pt-agent-message-id="{terminal_message["messageId"]}"]'
            '[data-pt-agent-terminal-status="cancelled"]'
        )
        self.dom_evidence["cancelled"] = self.step(
            "recovered_terminal_visible",
            lambda: self.wait_visible_element(terminal_selector, "visible recovered cancellation"),
        )
        self.step(
            "restart_terminal_native_runtime",
            lambda: self.restart_native_runtime(reconfigure_station=True),
        )
        self.step("reload_agent_navigation", lambda: self.click_primary_navigation("agent", "reloaded Agent"))
        self.dom_evidence["reloaded"] = self.step(
            "terminal_history_reloaded",
            lambda: self.wait_visible_element(
                terminal_selector,
                "cancelled history after restart",
            ),
        )
        require(self.runtime_snapshot().get("isStreaming") is False,
                "terminal history left a loading projection after restart")
        require(self.dom_state(
            f'[data-pt-agent-message-id="{terminal_message["messageId"]}"]',
        )["count"] == 1, "restart duplicated the recovered assistant")
        for assertion_id in (
            "agent.native.turn.send-while-running",
            "agent.native.turn.fifo-successor",
            "agent.native.turn.stop-isolated",
            "agent.native.turn.recovered-stop",
            "agent.native.turn.terminal-lineage",
            "agent.native.turn.restart-no-loading-orphan",
        ):
            self.assertions.append({"id": assertion_id, "status": "pass"})

    def run_stream_resilience(self) -> None:
        proxy = self.proxy
        require(proxy is not None, "stream resilience requires a fault proxy")
        self.step("login", self.login)
        self.step("navigate_and_configure", self.navigate_and_configure)
        self.step("send_replay_turn", lambda: self.send_long_turn("R6 replay"))
        before_fault = self.step(
            "wait_active_turn",
            lambda: wait_until(
                lambda: self.active_snapshot(minimum_seq=2),
                "persisted active Agent turn",
                interval=0.02,
            ),
        )
        operation = before_fault["operation"]
        conversation_id = str(operation["conversationId"])
        turn_id = str(operation["turnId"])
        before_seq = int(operation["lastEventSeq"])
        before_content = str((before_fault.get("assistant") or {}).get("content") or "")
        self.dom_evidence["beforeFault"] = {
            "runtime": {
                "currentSessionKey": before_fault.get("currentSessionKey"),
                "isStreaming": before_fault.get("isStreaming"),
                "operationCount": before_fault.get("operationCount"),
                "operation": operation,
                "assistantContentLength": len(before_content),
            },
            "composer": self.dom_state("[data-pt-agent-composer]"),
            "operationTray": self.dom_state("[data-pt-agent-operation-status]"),
            "buttons": self.dom_state("button"),
        }
        require(
            before_fault.get("isStreaming") is True,
            "active operation is not projected as current-session streaming",
        )
        stop_dom = self.step(
            "stop_control_visible",
            lambda: wait_until(
                lambda: (
                    state
                    if (
                        state := self.dom_state(
                            "[data-pt-agent-stop]"
                        )
                    ).get("visible")
                    else None
                ),
                "visible Agent stop control",
                15,
            ),
        )

        self.step("cut_station_transport", proxy.cut)
        reconciling = self.step(
            "reconciling_visible",
            lambda: wait_until(
                lambda: (
                    state
                    if (
                        (
                            state := self.dom_state(
                                '[data-pt-agent-operation-status="reconciling"]'
                            )
                        ).get("visible")
                        and self.runtime_snapshot().get("operation", {}).get("runState")
                        == "reconciling"
                    )
                    else None
                ),
                "visible reconciling operation",
                30,
            ),
        )
        self.step("restore_station_transport", proxy.restore)
        completed = self.step(
            "cursor_replay_completed",
            lambda: wait_until(
                lambda: self.completed_snapshot(conversation_id),
                "cursor replay completion",
                DEFAULT_TIMEOUT,
            ),
        )
        after_seq = int(completed["operation"].get("lastEventSeq") or 0)
        assistant_content = str(completed["assistant"]["content"])
        require(after_seq > before_seq, "cursor did not advance after reconnect")
        require(
            assistant_content.startswith(before_content),
            "replayed projection lost the acknowledged prefix",
        )
        station = self.step(
            "station_replay_readback",
            lambda: self.conversation_readback(conversation_id),
        )
        station_assistant = next(
            (
                message
                for message in station.get("messages", [])
                if isinstance(message, dict)
                and message.get("role") == "assistant"
                and message.get("turnId") == turn_id
            ),
            None,
        )
        require(
            isinstance(station_assistant, dict),
            "Station readback is missing the replayed assistant message",
        )
        require(
            station_assistant.get("content") == assistant_content,
            "Desktop replay projection differs from Station persisted content",
        )
        self.station_readback["replay"] = {
            "conversationId": conversation_id,
            "turnId": turn_id,
            "beforeSeq": before_seq,
            "afterSeq": after_seq,
            "stationMessageId": station_assistant.get("messageId"),
            "contentMatches": True,
        }
        self.dom_evidence["reconciling"] = reconciling
        self.dom_evidence["stopControl"] = stop_dom

        self.step("send_identity_boundary_turn", lambda: self.send_long_turn("R6 logout"))
        identity_active = self.step(
            "wait_identity_boundary_turn",
            lambda: wait_until(
                lambda: self.active_snapshot(minimum_seq=1),
                "active turn before logout",
            ),
        )
        identity_operation = identity_active["operation"]
        identity_turn_id = str(identity_operation["turnId"])
        identity_conversation_id = str(identity_operation["conversationId"])
        logout = self.step("logout_during_active_turn", lambda: self.harness("logout"))
        require(logout.get("operationCount") == 0, "logout left Agent operations alive")
        require(
            logout.get("previousOperationsAborted") is True,
            "logout did not abort every previous Agent operation",
        )
        auth_snapshot = self.step(
            "auth_gate_isolated",
            lambda: wait_until(
                lambda: (
                    {
                        "operation": operation_state,
                        "backgroundOperation": background_state,
                        "login": login_state,
                    }
                    if (
                        not (operation_state := self.dom_state(
                            "[data-pt-agent-operation-status]"
                        )).get("visible")
                        and not (background_state := self.dom_state(
                            "[data-pt-agent-background-operation-status]"
                        )).get("visible")
                        and (login_state := self.dom_state(
                            "[data-login-email], [data-login-add-account], [data-login-tab]"
                        )).get("visible")
                    )
                    else None
                ),
                "isolated auth gate with no Agent operation tray",
                30,
            ),
        )
        self.dom_evidence["authGate"] = auth_snapshot

        self.step("relogin", self.login)
        after_relogin = self.step("relogin_projection_isolated", self.runtime_snapshot)
        require(
            after_relogin.get("operationCount") == 0
            and after_relogin.get("messageCount") == 0,
            "re-login restored a previous actor operation projection",
        )
        persisted = self.step(
            "station_identity_boundary_readback",
            lambda: self.conversation_readback(identity_conversation_id),
        )
        persisted_turn_messages = [
            message
            for message in persisted.get("messages", [])
            if isinstance(message, dict)
            and message.get("turnId") == identity_turn_id
        ]
        require(
            bool(persisted_turn_messages),
            "Station readback is missing the operation aborted at logout",
        )
        self.station_readback["identityBoundary"] = {
            "conversationId": identity_conversation_id,
            "turnId": identity_turn_id,
            "persistedTurnMessageCount": len(persisted_turn_messages),
            "clientOperationCountAfterRelogin": after_relogin.get("operationCount"),
        }
        self.assertions.extend(
            [
                {
                    "id": "r6.reconciling.visible",
                    "status": "pass",
                    "beforeSeq": before_seq,
                    "afterSeq": after_seq,
                },
                {
                    "id": "r6.cursor-replay.station-equal",
                    "status": "pass",
                    "conversationId": conversation_id,
                    "turnId": turn_id,
                },
                {
                    "id": "r6.identity-boundary.zero-tray",
                    "status": "pass",
                    "turnId": identity_turn_id,
                },
                {
                    "id": "r6.identity-boundary.station-readback",
                    "status": "pass",
                    "turnId": identity_turn_id,
                },
            ]
        )

    def run_attachment(self) -> None:
        self.step("login", self.login)
        self.step("navigate_and_configure", self.navigate_and_configure)
        locale = self.step(
            "set_locale",
            lambda: self.harness(
                "setFoundationLocale",
                {"locale": "en"},
                timeout=30,
            ),
        )
        require(
            isinstance(locale, Mapping) and locale.get("locale") == "en",
            "Attachment journey locale did not converge",
        )
        sample_id = f"attachment-{self.runtime_manifest.get('runId', '')}"
        required_roles = (
            "runtimeAttestation",
            "receiver-dom",
            "station-readback",
            "runtime-events",
            "measurement-report",
            "side-effect-count",
            "replay",
            "cleanup",
        )
        captures: dict[str, dict[str, Any]] = {}
        for cell, step_name in (
            ("AS-F05", "attachment_admission"),
            ("BASE-ATTACHMENT_REJECTED", "attachment_rejection_surface"),
        ):
            capture = self.step(
                step_name,
                lambda cell=cell: self.harness(
                    "foundationDirectProbe",
                    {
                        "platform": "desktop_app",
                        "locale": "en",
                        "cell": cell,
                        "sampleId": f"{sample_id}-{cell.lower()}",
                    },
                    timeout=300,
                ),
            )
            require(
                isinstance(capture, Mapping),
                f"Attachment journey returned invalid {cell} evidence",
            )
            assert_group_one_capture(
                DirectRuntimeProbeInput(
                    platform="desktop_app",
                    locale="en",
                    cell=cell,
                    sample_id=f"{sample_id}-{cell.lower()}",
                ),
                capture,
            )
            assertions = capture.get("assertions")
            require(
                isinstance(assertions, Mapping)
                and bool(assertions)
                and all(value is True for value in assertions.values()),
                f"Attachment journey did not satisfy every {cell} assertion",
            )
            missing_roles = sorted(
                role for role in required_roles
                if not isinstance(capture.get(role), Mapping)
            )
            require(
                not missing_roles,
                f"Attachment journey {cell} is missing evidence roles: "
                + ", ".join(missing_roles),
            )
            receiver_dom = capture["receiver-dom"]
            station_readback = capture["station-readback"]
            runtime_events = capture["runtime-events"]
            replay = capture["replay"]
            product_cleanup = capture["cleanup"]
            require(
                receiver_dom.get("visible") is True,
                f"Attachment journey {cell} receiver evidence is not visible",
            )
            require(
                station_readback.get("entityKind") in {
                    "agent-conversation-readback",
                    "agent-attachment-pre-admission",
                }
                and bool(station_readback.get("stateHash")),
                f"Attachment journey {cell} Station readback is incomplete",
            )
            require(
                int(runtime_events.get("sequence") or 0) > 0,
                f"Attachment journey {cell} runtime event is missing",
            )
            require(
                replay.get("equal") is True,
                f"Attachment journey {cell} replay readback diverged",
            )
            require(
                product_cleanup.get("status") == "clean",
                f"Attachment journey {cell} product cleanup was not clean",
            )
            assertion_prefix = cell.lower().replace("_", "-")
            self.assertions.extend(
                {
                    "id": f"{assertion_prefix}.{assertion_id}",
                    "status": "pass",
                }
                for assertion_id in sorted(assertions)
            )
            captures[cell] = dict(capture)

        self.dom_evidence = {
            cell: capture["receiver-dom"]
            for cell, capture in captures.items()
        }
        self.station_readback = {
            cell: capture["station-readback"]
            for cell, capture in captures.items()
        }
        self.journey_evidence = captures

    def best_effort_logout(self) -> None:
        if self.driver is None:
            return
        try:
            snapshot = self.runtime_snapshot()
            if snapshot.get("authenticated"):
                self.harness("logout", timeout=30)
        except Exception:  # noqa: BLE001 - cleanup result records failures separately.
            pass

    def cleanup_lifecycle_fixtures(self) -> list[str]:
        failures: list[str] = []
        context_fixture = getattr(self, "context_window_fixture", None)
        if context_fixture is not None:
            try:
                self.journey_evidence["contextWindowFixtureCleanup"] = context_fixture.close()
                self.context_window_fixture = None
            except Exception as error:
                failures.append(f"Context window fixture cleanup: {error}")
        if self.driver is None:
            if (self.lifecycle_fixture_ids or self.cli_provider_fixture
                    or self.chat_provider_fixture_ids or self.chat_provider_restore
                    or self.chat_skill_fixture_ids or self.chat_mcp_fixture_names):
                failures.append("owned Agent or Provider fixtures remain without a command transport")
            dashboard = getattr(self, "dashboard", None)
            if dashboard is not None:
                try:
                    dashboard.stop()
                except Exception as error:
                    failures.append(f"Dashboard Suite cleanup: {error}")
            return failures
        if self.journey == "cli-provider" and self.cli_provider_sample_id:
            try:
                self.harness("cleanupCliProviderSessionOperation",
                             {"sampleId": self.cli_provider_sample_id}, timeout=130)
            except Exception as error:
                failures.append(f"Original CLI session operation cleanup: {error}")
            for name in getattr(self, "cli_provider_hook_names", []):
                try:
                    result = self.harness("cleanupCliProviderHooks", {"name": name}, timeout=120)
                    require(result.get("status") == "clean", "CLI Hook cleanup was not confirmed")
                except Exception as error:
                    failures.append(f"CLI Hook cleanup: {error}")
            try:
                residue = self.harness(
                    "cleanupCliProviderPrimaryResidue",
                    {"sampleId": self.cli_provider_sample_id},
                    timeout=120,
                )
                if (
                    not isinstance(residue, Mapping)
                    or residue.get("status") != "clean"
                ):
                    failures.append(
                        f"CLI Provider residue cleanup: {residue}"
                    )
                else:
                    self.lifecycle_fixture_ids.clear()
                    self.cli_provider_fixture = None
            except Exception as error:  # noqa: BLE001
                failures.append(f"CLI Provider residue cleanup: {error}")
        try:
            profile_open = self.visible_element_state(
                self.lifecycle_selector("profile_back")
            ) is not None
        except Exception as error:  # noqa: BLE001 - continue residue cleanup.
            profile_open = False
            failures.append(f"Agent profile inspection: {error}")
        if profile_open:
            try:
                self.click_visible(
                    self.lifecycle_selector("profile_back"),
                    "Agent profile back control",
                )
            except Exception as error:  # noqa: BLE001 - continue residue cleanup.
                failures.append(f"Agent profile exit: {error}")
        for skill in reversed(tuple(self.chat_skill_fixture_ids)):
            try:
                self.invoke_readback_command(
                    "skills_delete",
                    {
                        "agent_id": skill["agentId"],
                        "library_scope": skill.get("libraryScope", 1),
                        "id": skill["skillId"],
                    },
                )
                self.chat_skill_fixture_ids.remove(skill)
            except Exception as error:
                failures.append(
                    f"Chat Suite Skill {skill.get('skillId', '')} cleanup: {error}"
                )
        for agent_id in reversed(tuple(self.lifecycle_fixture_ids)):
            if (self.journey in {"chat-conversation", "clarification-restore", "workspace-read"}
                    or (self.journey in RETAINED_DEVICE_JOURNEYS
                        and self.journey_evidence.get("requestStarted")
                        and not self.journey_evidence.get("workspaceTurnSettled"))):
                try:
                    self.station_readback["fixtureTurnCleanup"] = self.harness(
                        "cancelWorkspaceReadFixtureTurn", {"agentId": agent_id}, timeout=30,
                    )
                except Exception as error:
                    failures.append(f"Native tool turn cleanup: {error}")
            for object_ref in sorted(self.owned_workspace_object_refs):
                try:
                    result = self.invoke_readback_command(
                        "oss_delete_file", {"key": object_ref},
                    )
                    self.station_readback.setdefault("privateCopyCleanup", []).append(result)
                    self.owned_workspace_object_refs.remove(object_ref)
                except Exception as error:
                    failures.append(f"Workspace artifact private copy cleanup: {error}")
            try:
                self.harness(
                    "cleanupChatSuiteCapabilityBindings",
                    {"agentId": agent_id},
                    timeout=120,
                )
            except Exception as error:  # noqa: BLE001 - continue Agent cleanup.
                failures.append(
                    f"Agent fixture {agent_id} capability cleanup: {error}"
                )
            try:
                if self.station_agent_absent(agent_id) is None:
                    preview = self.invoke_readback_command("agents_delete_preview", {"id": agent_id})
                    self.invoke_readback_command(
                        "agents_delete",
                        {"id": agent_id, "expected_scope_hash": preview.get("scopeHash") or preview.get("scope_hash")},
                    )
                    wait_until(
                        lambda: self.station_agent_absent(agent_id),
                        f"Agent {agent_id} cleanup readback",
                    )
                self.lifecycle_fixture_ids.remove(agent_id)
            except Exception as error:  # noqa: BLE001 - cleanup must remove residue.
                failures.append(f"Agent fixture {agent_id} cleanup: {error}")
        for name in reversed(tuple(self.chat_mcp_fixture_names)):
            try:
                self.invoke_readback_command("mcp_delete_server", {"name": name})
                self.chat_mcp_fixture_names.remove(name)
            except Exception as error:
                failures.append(f"Chat Suite MCP {name} cleanup: {error}")
        if self.journey.startswith("chat-") and self.cli_provider_fixture:
            try:
                self.invoke_readback_command(
                    "provider_delete",
                    {"id": self.cli_provider_fixture["providerId"]},
                )
                self.cli_provider_fixture = None
            except Exception as error:
                failures.append(f"Chat Suite Provider cleanup: {error}")
        for provider_id in reversed(tuple(self.chat_provider_fixture_ids)):
            try:
                self.dashboard.delete_fixture(provider_id)
                self.chat_provider_fixture_ids.remove(provider_id)
            except Exception as error:
                failures.append(f"Chat Suite Provider {provider_id} cleanup: {error}")
        for provider_id, original in tuple(self.chat_provider_restore.items()):
            try:
                current = self.dashboard.api(
                    "provider/get", {"provider_id": provider_id},
                )["provider"]
                require(int(current["version"]) == original["last_mutation_version"],
                        "CLI fixture changed after discovery; cleanup refused")
                if original["version"] == 0:
                    if int(current["version"]) != 0:
                        self.dashboard.api("provider/delete", {
                            "provider_id": provider_id, "version": int(current["version"]),
                        })
                elif int(current["version"]) != original["version"]:
                    self.dashboard.api("provider/update", {
                        "provider_id": provider_id, "enabled": original["enabled"],
                        "version": int(current["version"]),
                        "runtime_config": original["runtime_config"],
                    })
                restored = self.dashboard.api(
                    "provider/get", {"provider_id": provider_id},
                )["provider"]
                require(restored["runtime_config"] == original["runtime_config"]
                        and restored["enabled"] == original["enabled"]
                        and (original["version"] != 0 or int(restored["version"]) == 0),
                        "CLI fixture configuration was not restored")
                del self.chat_provider_restore[provider_id]
            except Exception as error:
                failures.append(f"Chat Suite CLI {provider_id} restore: {error}")
        dashboard = getattr(self, "dashboard", None)
        if dashboard is not None:
            try:
                dashboard.stop()
            except Exception as error:
                failures.append(f"Dashboard Suite cleanup: {error}")
        return failures

    def cleanup_minimum_usable_resources(self) -> list[str]:
        failures: list[str] = []
        harness_cleanup: Any = None
        if self.minimum_harness_state is not None and self.driver is not None:
            try:
                harness_cleanup = self.harness(
                    "runMcpLifecycleDevelopment",
                    {
                        "phase": "cleanup",
                        "sampleId": "minimum-usable-cleanup",
                        "serverName": self.minimum_harness_state["serverName"],
                        "state": self.minimum_harness_state,
                    },
                    timeout=300,
                )
                if (
                    not isinstance(harness_cleanup, Mapping)
                    or harness_cleanup.get("status") != "clean"
                ):
                    failures.append(
                        f"minimum usable Harness cleanup: {harness_cleanup}"
                    )
                else:
                    self.minimum_harness_state = None
            except Exception as error:  # noqa: BLE001
                failures.append(f"minimum usable Harness cleanup: {error}")
        if self.minimum_harness_state is not None:
            failures.append("minimum usable Harness state remains")

        bridge_cleanup: Any = None
        if self.minimum_provider_bridge is not None:
            try:
                bridge_cleanup = self.minimum_provider_bridge.stop()
                if bridge_cleanup.get("status") != "clean":
                    failures.append(
                        f"minimum usable provider bridge: {bridge_cleanup}"
                    )
            except Exception as error:  # noqa: BLE001
                failures.append(f"minimum usable provider bridge: {error}")
            self.minimum_provider_bridge = None

        provider_stopped = self.minimum_provider_fixture is None
        if self.minimum_provider_fixture is not None:
            try:
                self.minimum_provider_fixture.stop()
                provider_stopped = True
            except Exception as error:  # noqa: BLE001
                failures.append(f"minimum usable provider fixture: {error}")
            self.minimum_provider_fixture = None

        fixture_storage_released = self.minimum_fixture_root is None
        if self.minimum_fixture_root is not None:
            shutil.rmtree(self.minimum_fixture_root, ignore_errors=True)
            fixture_storage_released = not self.minimum_fixture_root.exists()
            if not fixture_storage_released:
                failures.append(
                    "minimum usable MCP fixture storage remains"
                )
            self.minimum_fixture_root = None

        self.minimum_resource_cleanup = {
            "status": "clean" if not failures else "failed",
            "harness": harness_cleanup,
            "providerBridge": bridge_cleanup,
            "providerFixtureStopped": provider_stopped,
            "fixtureStorageReleased": fixture_storage_released,
            "failures": list(failures),
        }
        return failures

    def cleanup(self) -> dict[str, Any]:
        failures = self.cleanup_minimum_usable_resources()
        if getattr(self, "thread_reading_fixture", None) is not None:
            try:
                self.station_readback["threadFixtureCleanup"] = self.thread_reading_fixture.close()
                self.thread_reading_fixture = None
            except Exception as error:
                failures.append(f"Thread reading fixture cleanup: {error}")
        if self.first_turn_provider_fixture:
            try:
                self.invoke_readback_command(
                    "provider_delete", {"id": self.first_turn_provider_fixture},
                )
                self.first_turn_provider_fixture = None
            except Exception as error:
                failures.append(f"Owned Provider cleanup: {error}")
        failures.extend(self.cleanup_lifecycle_fixtures())
        if self.cli_hook_http_process is not None:
            try:
                self.cli_hook_http_process.terminate()
                try:
                    self.cli_hook_http_process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    self.cli_hook_http_process.kill()
                    self.cli_hook_http_process.wait(timeout=5)
                require(not port_open(self.cli_hook_http_port), "Owned HTTP MCP port was not released")
                self.cli_hook_http_process = None
            except Exception as error:
                failures.append(f"CLI HTTP Hook Fixture cleanup: {error}")
            finally:
                if self.cli_hook_http_log is not None:
                    self.cli_hook_http_log.close()
                    self.cli_hook_http_log = None
        if (
            self.direct_fault_proxy is not None
            or self.direct_station_transport_override is not None
        ):
            try:
                self.release_direct_station_fault_route()
            except Exception as error:
                failures.append(f"Direct Station fault route cleanup: {error}")
        if self.chat_station_origin is not None:
            try:
                self.chat_station_origin.restore()
                self.station_readback["canonicalOriginRestored"] = True
            except Exception as error:
                failures.append(f"Station canonical origin restoration: {error}")
        if self.runtime_binding is not None:
            try:
                self.station_readback["bindingProof"] = (
                    self.runtime_binding.binding_proof_evidence()
                )
            except Exception as error:
                failures.append(f"runtime-binding proof: {error}")
            try:
                for session in reversed(self.runtime_sessions):
                    session.stop()
                log_chunks: list[bytes] = []
                for index, session in enumerate(self.runtime_sessions, start=1):
                    launcher = getattr(session, "launcher", None)
                    if isinstance(launcher, MakeDesktopLauncher):
                        log_chunks.append(launcher.managed_runtime_log_bytes())
                    if session.log_path is None or not session.log_path.is_file():
                        continue
                    try:
                        content = session.log_path.read_bytes()[-1_000_000:]
                    except OSError as error:
                        failures.append(
                            f"native session {index} log capture: {error}"
                        )
                        continue
                    log_chunks.append(f"\n=== native session {index} ===\n".encode())
                    log_chunks.append(content)
                self.desktop_log_bytes = b"".join(log_chunks)
                audit = self.runtime_binding.finalize_cleanup(
                    self.runtime_sessions,
                    {self.client["id"]: self.client},
                )
                if (
                    audit.get("cleanupErrors")
                    or audit.get("tunnelFailures")
                    or any(
                        audit.get(key) is not True
                        for key in (
                            "portsReleased", "processesReleased",
                            "storageReleased", "logsReleased",
                        )
                    )
                ):
                    failures.append(f"runtime-binding cleanup: {audit}")
            except Exception as error:
                audit = {"error": str(error)}
                failures.append(f"runtime-binding cleanup: {error}")
            if self.proxy is not None:
                self.proxy.close()
            self.tauri_driver = None
            self.driver = None
            if audit.get("processesReleased") is True and self.run_root.exists():
                try:
                    shutil.rmtree(self.run_root)
                except OSError as error:
                    failures.append(f"local fixture cleanup: {error}")
            local_fixture_root_released = not self.run_root.exists()
            if not local_fixture_root_released:
                failures.append(f"local fixture root remains: {self.run_root}")
            self.cleanup_evidence = {
                "status": "failed" if failures else "passed",
                "runtimeBinding": audit,
                "localFixtureRootReleased": local_fixture_root_released,
                "failures": failures,
            }
            return self.cleanup_evidence
        self.best_effort_logout()
        if self.tauri_driver is not None:
            try:
                self.tauri_driver.stop()
            except Exception as error:  # noqa: BLE001
                failures.append(f"tauri-driver: {error}")
            self.tauri_driver = None
        self.driver = None
        if self.proxy is not None:
            self.proxy.close()
        if self.desktop_log.is_file():
            try:
                self.desktop_log_bytes += self.desktop_log.read_bytes()
            except OSError as error:
                failures.append(f"desktop-log: {error}")
        shutil.rmtree(self.run_root, ignore_errors=True)
        ports = {
            "gateway": not port_open(self.gateway_port),
            "renderer": not port_open(self.renderer_port),
            "webdriver": not port_open(self.webdriver_port),
            "faultProxy": (
                self.proxy is None or not port_open(self.proxy.port)
            ),
        }
        if not all(ports.values()):
            failures.append(f"ports still listening: {ports}")
        if self.run_root.exists():
            failures.append(f"run storage remains: {self.run_root}")
        self.cleanup_evidence = {
            "status": "passed" if not failures else "failed",
            "portsReleased": ports,
            "storageReleased": not self.run_root.exists(),
            "minimumUsableResources": self.minimum_resource_cleanup,
            "failures": failures,
        }
        return self.cleanup_evidence


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--journey",
        choices=tuple(GATE_BY_JOURNEY),
        default="turn",
    )
    return parser.parse_args()


def run_journey(journey_name: str) -> int:
    gate_id = GATE_BY_JOURNEY[journey_name]
    status = "failed"
    failure = ""
    runner: AgentNativeJourney | None = None
    suite_runtime: dict[str, Any] | None = None
    with ArtifactSession(repo_root=REPO_ROOT, gate_id=gate_id) as artifacts:
        started_at = now_iso()
        try:
            runner = AgentNativeJourney(journey_name)
            if journey_name == "workspace-artifact":
                prepare_workspace_artifact_suite(runner)
            if journey_name == "cli-provider":
                runner.prepare_cli_provider_suite()
            if journey_name == "scheduler":
                from tooling.acceptance.gates.agent.scheduled_wake_journey import (
                    finish_scheduled_wake_suite,
                    prepare_scheduled_wake_suite,
                    record_scheduled_wake_client,
                    run_scheduled_wake,
                )
                prepare_scheduled_wake_suite(runner)
            if journey_name == "minimum-usable-chat":
                runner.step(
                    "seed_native_actor_identity",
                    runner.seed_minimum_usable_actor_identity,
                )
            runner.step("start_native_runtime", runner.start)
            if journey_name == "cli-provider":
                runner.cli_provider_suite.record(
                    "client-launch", resource_id=f'{runner.client["id"]}:{runner.tauri_driver.process_id}',
                )
            if journey_name == "workspace-artifact":
                record_workspace_artifact_client(runner)
            if journey_name == "scheduler":
                record_scheduled_wake_client(runner)
            runner.step(
                "station_transport_health",
                runner.verify_station_transport_health,
            )
            runner.step("configure_active_station", runner.configure_station)
            if journey_name == "stream-resilience":
                runner.run_stream_resilience()
            elif journey_name == "attachment":
                runner.run_attachment()
            elif journey_name == "core-lifecycle":
                runner.run_core_lifecycle()
            elif journey_name == "cli-provider":
                runner.run_cli_provider()
            elif journey_name == "minimum-usable-chat":
                runner.run_minimum_usable_chat()
            elif journey_name == "first-turn":
                runner.run_first_turn()
            elif journey_name == "scheduler":
                run_scheduled_wake(runner)
            elif journey_name == "computer-use":
                from tooling.acceptance.gates.agent.computer_use_journey import run_computer_use
                run_computer_use(runner)
            elif journey_name == "workspace-read":
                run_workspace_read(runner, wait_until, require)
            elif journey_name == "workspace-artifact":
                run_workspace_artifact(runner, wait_until, require)
            elif journey_name == "workspace-diff":
                run_workspace_diff(runner, wait_until, require)
            elif journey_name == "workspace-command":
                run_workspace_command(runner, wait_until, require)
            elif journey_name == "workspace-order":
                run_workspace_order(runner, wait_until, require)
            elif journey_name == "workspace-stop":
                from tooling.acceptance.gates.agent.workspace_stop_journey import run_workspace_stop
                run_workspace_stop(runner, wait_until, require)
            elif journey_name == "window-close-restore":
                from tooling.acceptance.gates.agent.window_close_restore_journey import run_window_close_restore
                run_window_close_restore(runner)
            elif journey_name == "rate-limit-retry":
                from tooling.acceptance.gates.agent.rate_limit_retry_journey import run_rate_limit_retry
                run_rate_limit_retry(runner)
            elif journey_name == "topic-model-scope":
                from tooling.acceptance.gates.agent.topic_model_scope_journey import run_topic_model_scope
                run_topic_model_scope(runner)
            elif journey_name == "queue-edit":
                from tooling.acceptance.gates.agent.queue_edit_journey import run_queue_edit
                run_queue_edit(runner)
            elif journey_name == "agent-delete-scope":
                from tooling.acceptance.gates.agent.agent_delete_scope_journey import run_agent_delete_scope
                run_agent_delete_scope(runner)
            elif journey_name == "context-compaction":
                from tooling.acceptance.gates.agent.context_compaction_journey import run_context_compaction
                run_context_compaction(runner)
            elif journey_name == "skill-zip-scope":
                from tooling.acceptance.gates.agent.skill_zip_scope_journey import run_skill_zip_scope
                run_skill_zip_scope(runner)
            elif journey_name == "browser-screenshot-scope":
                from tooling.acceptance.gates.agent.browser_screenshot_scope_journey import run_browser_screenshot_scope
                run_browser_screenshot_scope(runner)
            elif journey_name == "browser-dock-input":
                from tooling.acceptance.gates.agent.browser_dock_input_journey import run_browser_dock_input
                run_browser_dock_input(runner)
            elif journey_name == "topic-isolation":
                from tooling.acceptance.gates.agent.topic_isolation_journey import run_topic_isolation
                run_topic_isolation(runner)
            elif journey_name == "clarification-restore":
                from tooling.acceptance.gates.agent.clarification_restore_journey import run_clarification_restore
                run_clarification_restore(runner)
            elif journey_name == "mcp-binding-revocation":
                from tooling.acceptance.gates.agent.mcp_binding_revocation_journey import run_mcp_binding_revocation
                run_mcp_binding_revocation(runner)
            else:
                runner.run_turn()
            status = "passed"
        except Exception as error:  # noqa: BLE001 - Gate must persist failure evidence.
            failure = str(error)
            if runner is not None and runner.driver is not None:
                if "capabilitySessionUnavailable" in failure:
                    try:
                        runner.station_readback["capabilitySessionFailure"] = runner.harness(
                            "debugCapabilitySnapshot",
                        )
                        runner.dom_evidence["capabilityFailureRuntime"] = runner.runtime_snapshot()
                    except Exception as diagnostic_error:
                        runner.station_readback["capabilitySessionFailure"] = {
                            "diagnosticError": str(diagnostic_error),
                        }
                if runner.tauri_driver is not None and isinstance(
                    runner.tauri_driver.launcher, MakeDesktopLauncher,
                ):
                    try:
                        runner.desktop_log_bytes += runner.tauri_driver.launcher.managed_runtime_log_bytes()
                    except OSError as log_error:
                        runner.station_readback["nativeLogCaptureFailure"] = {
                            "error": str(log_error),
                        }
                try:
                    runner.screenshots["first-failure"] = runner.driver.get_screenshot_as_png()
                except Exception:
                    pass
        finally:
            cleanup = (
                runner.cleanup()
                if runner is not None
                else {"status": "not-started", "failures": []}
            )
            if cleanup.get("status") == "failed":
                status = "failed"
                cleanup_failure = "; ".join(cleanup.get("failures") or [])
                failure = (
                    f"{failure}; cleanup failed: {cleanup_failure}"
                    if failure
                    else f"cleanup failed: {cleanup_failure}"
                )
            if runner is not None and getattr(runner, "workspace_artifact_suite", None) is not None:
                suite_runtime = finish_workspace_artifact_suite(runner, cleanup)
                if suite_runtime["result"] != "PASS":
                    status = "failed"
                    if not failure:
                        failure = "Artifact Suite runtime contract failed: " + "; ".join(
                            row["detail"] for row in suite_runtime["findings"]
                        )
            if runner is not None and getattr(runner, "cli_provider_suite", None) is not None:
                suite_runtime = runner.finish_cli_provider_suite(cleanup)
                if suite_runtime["result"] != "PASS":
                    status = "failed"
                    if not failure:
                        failure = "CLI Suite runtime contract failed: " + "; ".join(
                            row["detail"] for row in suite_runtime["findings"]
                        )
            if runner is not None and getattr(runner, "scheduled_wake_suite", None) is not None:
                suite_runtime = finish_scheduled_wake_suite(runner, cleanup)
                if suite_runtime["result"] != "PASS":
                    status = "failed"
                    if not failure:
                        failure = "Scheduled Suite runtime contract failed: " + "; ".join(
                            row["detail"] for row in suite_runtime["findings"]
                        )

        attachment_journey = journey_name == "attachment"
        cli_provider_journey = journey_name == "cli-provider"
        lifecycle_journey = journey_name == "core-lifecycle"
        minimum_usable_journey = journey_name == "minimum-usable-chat"
        if attachment_journey:
            phase = "F3 Context And Resource Intelligence"
            bom = ["C08"]
            spec = [
                "tooling/acceptance/features/agent-attachment-reference.yaml",
                "docs/architecture/domains/agent/execution-plans/"
                "20260817-modern-chat-agent-v2-execution.md",
            ]
            gate_claim = (
                "C08 requires opaque authorized refs, admission before provider "
                "execution, persisted attribution, visible attachment projection, "
                "authorized download, and cleanup."
            )
        elif minimum_usable_journey:
            phase = "Minimum Usable Agent Chat"
            bom = ["agent-minimum-usable-chat"]
            spec = [
                "tooling/acceptance/features/"
                "agent-minimum-usable-chat.yaml",
                "docs/architecture/domains/agent/execution-plans/"
                "20261001-minimum-usable-agent-chat/plan.md",
            ]
            gate_claim = (
                "One profile-two Native client must configure and select a "
                "Direct Model Agent, bind a ready MCP capability, complete one "
                "Station-governed invocation and final Assistant response, "
                "then restore that Agent, conversation, binding, and response "
                "after native restart."
            )
        elif cli_provider_journey:
            phase = "CLI Provider Primary Journey"
            bom = ["agent-cli-provider-primary"]
            spec = [
                "tooling/acceptance/features/agent-cli-provider-primary.yaml",
                "tooling/acceptance/matrices/"
                "agent-cli-provider-primary-native.yaml",
                "docs/architecture/domains/agent/provider-station-ownership/design.md",
                "docs/architecture/domains/agent/provider-station-ownership/integration.md",
            ]
            gate_claim = (
                "The selected native CLI configuration uses its original "
                "write-only account owner and typed execution choice. Real "
                "native input, distinct Conversation bindings, resumed sessions, "
                "restart, revocation and cleanup must be evidenced. Remaining "
                "required CLI lifecycle rows need their own receiver proof."
            )
        elif lifecycle_journey:
            phase = "Agent Core Lifecycle"
            bom = ["agent-core-lifecycle"]
            spec = [
                "tooling/acceptance/features/agent-core-lifecycle.yaml",
                "tooling/acceptance/matrices/agent-core-lifecycle-native.yaml",
            ]
            gate_claim = (
                "Agent core lifecycle requires native create, list, select, edit, "
                "duplicate, default, session-start, delete, negative state, "
                "Station readback, and cleanup evidence."
            )
        elif journey_name == "turn":
            phase = "Agent Turn Projection Ownership"
            bom = ["agent-turn-projection"]
            spec = ["docs/knowledge/invariants/agent-turn-projection-ownership.md"]
            gate_claim = (
                "Native Send admits a visible FIFO successor during streaming; "
                "Stop cancels only its owner; native restart restores a stoppable "
                "turn and one terminal assistant with admitted user lineage."
            )
        elif journey_name == "first-turn":
            phase = "Core Chat First Live Turn"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "One native text turn uses an existing configured model, "
                "persists one admitted lineage, and remains visible in the "
                "same Topic after reentry. Other core-chat clauses remain unproven."
            )
        elif journey_name == "computer-use":
            phase = "Native Computer Use"
            bom = ["agent-computer-use"]
            spec = ["tooling/acceptance/features/agent-computer-use.yaml"]
            gate_claim = (
                "The live model edits and saves the real native editor document "
                "with original screenshot and action lineage, preserves focus and "
                "the same task through pause/hide/reopen/keyboard resume, and "
                "cancels the original Station Turn through its native control."
            )
        elif journey_name == "workspace-read":
            phase = "Authorized Desktop Workspace Read"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "U02 uses the selected Standard workspace for real native file reads "
                "and fails closed for a synthetic file outside the grant."
            )
        elif journey_name == "workspace-artifact":
            phase = "Desktop Workspace Artifact Delivery"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U03 generates, opens and downloads a byte-identical workspace artifact."
        elif journey_name == "workspace-diff":
            phase = "Desktop Workspace Artifact Changes"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U04 shows receipt-backed file changes and preserves native exports."
        elif journey_name == "scheduler":
            phase = "Native Scheduled Session Wake"
            bom = ["agent-scheduler"]
            spec = ["tooling/acceptance/features/agent-scheduler.yaml",
                    "docs/architecture/domains/agent/scheduled-session-wake/acceptance-matrix.md"]
            gate_claim = "Native scheduling approval, same-conversation due execution, focus, original notification and retained history."
        elif journey_name == "workspace-command":
            phase = "Desktop Workspace Command Verification"
            bom = ["agent-core-chat-loop"]
            spec = [
                "tooling/acceptance/features/agent-core-chat-loop.yaml",
                "tooling/acceptance/features/agent-workspace-coding-tools.yaml",
            ]
            gate_claim = (
                "U05 proves actual workspace coding against unchanged independent tests, "
                "original background start/read/wait/stop, fresh verified exit follow-up "
                "and the next dispatch after revocation."
            )
        elif journey_name == "workspace-order":
            phase = "Same-turn Station Replay and Native Reader"
            bom = ["agent-chat-production", "desktop-chat-surface"]
            spec = [
                "tooling/acceptance/features/agent-chat-production.yaml",
                "tooling/acceptance/features/desktop-chat-surface.yaml",
            ]
            gate_claim = (
                "U07 compares the native reader with the same Turn's Station events and "
                "proves shared transcript scrolling, message actions and structural borders."
            )
            if os.environ.get("PT_AGENT_WORKSPACE_ORDER_CASE") == "file-links":
                gate_claim = (
                    "Incremental U07 file-links Development check: actual read receipt, "
                    "working duration, pine divider, below-answer href and native File Dock. "
                    "Other U07 cases were not rerun and are outside this result."
                )
        elif journey_name == "workspace-stop":
            phase = "Native Turn Stop and Partial Artifact"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U11 stops new writes while preserving completed file bytes after cancellation and budget cutoff."
        elif journey_name == "window-close-restore":
            phase = "Native Nonterminal Snapshot Reload and Close Restoration"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "U12 verifies actual transport loss, native non-terminal snapshot reload and "
                "later original event delivery, then physical window closure, Station completion "
                "and original Topic/artifact restoration without repeated dispatch."
            )
        elif journey_name == "rate-limit-retry":
            phase = "Native 429 and Same-Provider Credential Recovery Baselines"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "U13 checks a typed Provider 429 with explicit same-Turn retry, and separately "
                "an upstream 401 followed by a Dashboard credential update and retry. It does "
                "not verify enforced backoff or unknown receipts."
            )
            if os.environ.get("PT_U13_SCENARIO") == "receipt-cold-restart":
                phase = "Native File Receipt Cold Restart"
                gate_claim = (
                    "One selected U13 file receipt boundary: cold native process restart, "
                    "original ToolCall recovery, retained user edit, and no repeated write. "
                    "This result does not prove the other receipt boundary, 429, or credential recovery."
                )
            if os.environ.get("PT_U13_SCENARIO") == "turn-direction-boundary":
                phase = "Native Original Turn Direction Boundary"
                case = os.environ.get("PT_U14_DIRECTION_CASE", "positive")
                gate_claim = (
                    f"One selected original {case} direction case at its exact receipt boundary. "
                    "Only the actual assertions in this result were exercised; other direction cases remain unverified."
                ) if case != "positive" else (
                    "One selected original receipt boundary proves retained/withdrawn directions, "
                    "idempotent receipt, unchanged FIFO identity, original A result in actual next "
                    "Provider input, and revised B file bytes. CR-05 also proves native cold restart. "
                    "Cancellation, revocation and unknown side-effect competition remain unverified."
                )
        elif journey_name == "agent-delete-scope":
            phase = "Native Reviewed Agent Deletion and Partial Cleanup Recovery"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "U21 checks concrete active-work blockers, deletion after Stop, unchanged original "
                "artifact versions and user files, changed-scope rejection, and same-dialog actual "
                "partial external cleanup recovery with completed members attempted only once."
            )
        elif journey_name == "context-compaction":
            phase = "Native Durable Context Window and Atomic Publication Recovery"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "U16 checks published context epochs, reuse after native restart, preserved original "
                "history and recovery after actual transaction failure. This is a bounded functional "
                "Journey, not a formal Acceptance or general model quality claim."
            )
        elif journey_name == "skill-zip-scope":
            phase = "Native Settings ZIP Import Scope Baseline"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U19 observes actual ZIP import, scope and target Agent picker without assuming adoption."
        elif journey_name == "browser-screenshot-scope":
            phase = "Native Browser Screenshot Boundary"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U22 observes real Dock screenshot bytes and the actual tools offered to the model."
        elif journey_name == "topic-model-scope":
            phase = "Native Direct Topic Model Scope"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U18 compares actual Direct calls and the existing Topic model switch boundary."
        elif journey_name == "queue-edit":
            phase = "Native Pending Turn Queue Edit"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "U09 checks visible explicit FIFO admission, original-position editing, cancellation, "
                "offline drafts and physical reopen before one execution of the edited input."
            )
        elif journey_name == "browser-dock-input":
            phase = "Native Browser Dock Input and Same-Task Handoff"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = (
                "U24 checks native Dock input, durable takeover, explicit same-origin lost-tab replacement, "
                "human login, fresh signed images and live-model continuation of the original task, "
                "then verifies duplicate return and stale-lease rejection."
            )
        elif journey_name == "topic-isolation":
            phase = "Native Topic and Actor Isolation"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U08 checks a live Topic switch, archived history and a delayed old actor result."
        elif journey_name == "clarification-restore":
            phase = "Native Pending Clarification Restore"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U10 restores the same pending question and verifies accepted, duplicate, and expired decisions."
        elif journey_name == "mcp-binding-revocation":
            phase = "Native MCP Binding Revocation"
            bom = ["agent-core-chat-loop"]
            spec = ["tooling/acceptance/features/agent-core-chat-loop.yaml"]
            gate_claim = "U20 settles one dispatched MCP call and denies the next call after disabling its binding."
        else:
            phase = "Residual Product Closure"
            bom = ["R6"]
            spec = [
                "tooling/acceptance/features/agent-stream-resilience.yaml",
                "docs/architecture/domains/agent/execution-plans/"
                "20260816-lobehub-parity-full-landing.md",
            ]
            gate_claim = (
                "R6 requires visible reconnecting state, monotonic cursor replay "
                "equal to Station readback, identity-boundary teardown, and "
                "resource cleanup."
            )
        assertions = runner.assertions if runner is not None else []
        if journey_name in DIRECT_DEVELOPMENT_JOURNEYS:
            assertions = [
                {**row, "name": row["id"], "passed": row["status"] == "pass"}
                for row in assertions
            ]
        report = {
            "artifactKind": "acceptance-gate-evidence-report",
            "gateId": gate_id,
            "journey": journey_name,
            "status": status,
            "completionStatus": "DONE" if status == "passed" else "FAILED",
            "proofStatus": "PROVEN" if status == "passed" else "UNPROVEN",
            "phase": phase,
            "bom": bom,
            "spec": spec,
            "gate": gate_claim,
            "sampleEmissionAllowed": status == "passed",
            "startedAt": started_at,
            "completedAt": now_iso(),
            "steps": runner.steps if runner is not None else [],
            "assertions": assertions,
            "runtimeManifest": (
                runner.runtime_manifest_ref
                if runner is not None
                else {}
            ),
            "stationReadback": (
                runner.station_readback if runner is not None else {}
            ),
            "receiverDom": runner.dom_evidence if runner is not None else {},
            "journeyEvidence": (
                runner.journey_evidence if runner is not None else {}
            ),
            "suiteRuntime": suite_runtime,
            "cleanup": cleanup,
            "error": failure,
        }
        evidence_metadata = {
            key: report[key]
            for key in (
                "status",
                "completionStatus",
                "proofStatus",
                "phase",
                "bom",
                "spec",
                "gate",
                "sampleEmissionAllowed",
            )
        }
        artifacts.write_json(
            "reports/agent-native-journey.json",
            report,
            role="report",
        )
        if suite_runtime is not None:
            artifacts.write_json(
                "evidence/suite-runtime.json", suite_runtime, role="suite-runtime",
            )
        artifacts.write_json(
            "evidence/receiver-dom.json",
            {
                "artifactKind": "agent-native-receiver-dom",
                **evidence_metadata,
                "evidence": report["receiverDom"],
            },
            role="receiver-dom",
        )
        artifacts.write_json(
            "evidence/station-readback.json",
            {
                "artifactKind": "agent-native-station-readback",
                **evidence_metadata,
                "evidence": report["stationReadback"],
            },
            role="station-readback",
        )
        artifacts.write_json(
            "evidence/cleanup.json",
            {
                "artifactKind": "agent-native-cleanup",
                **evidence_metadata,
                "evidence": cleanup,
            },
            role="cleanup",
        )
        if attachment_journey:
            artifacts.write_json(
                "evidence/attachment.json",
                {
                    "artifactKind": "agent-attachment-evidence",
                    **evidence_metadata,
                    "evidence": report["journeyEvidence"],
                },
                role="attachment-evidence",
            )
        if runner is not None and runner.desktop_log_bytes:
            artifacts.write_bytes(
                "logs/desktop.log",
                runner.desktop_log_bytes,
                media_type="text/plain",
            )
        if runner is not None:
            for filename, contents in runner.workspace_downloads.items():
                artifacts.write_bytes(
                    f"evidence/{filename}", contents,
                    media_type={".md": "text/markdown", ".csv": "text/csv"}.get(Path(filename).suffix, "text/plain"),
                    role=f"downloaded-workspace-artifact-{filename}",
                )
            for name, screenshot in runner.screenshots.items():
                artifacts.write_bytes(
                    f"screenshots/{name}.png", screenshot,
                    media_type="image/png",
                    role="screenshot" if name == "first-turn" else f"screenshot-{name}",
                )
        artifacts.complete(
            status=status,
            completion_status="DONE" if status == "passed" else "FAILED",
            proof_status="PROVEN" if status == "passed" else "UNPROVEN",
            runtime={
                "environment": "home-station",
                "profile": approved_profile_for_journey(journey_name),
                "journey": journey_name,
            },
        )

    if status == "passed":
        print(f"PASS: {gate_id}")
        return 0
    print(f"FAIL: {gate_id}: {failure}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    arguments = parse_args()
    raise SystemExit(run_journey(arguments.journey))
