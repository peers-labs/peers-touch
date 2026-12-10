#!/usr/bin/env python3
"""Reset disposable native Chat acceptance state while preserving actor identities."""

from __future__ import annotations

import argparse
from contextlib import closing
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import sqlite3
import subprocess
import threading
import time
from typing import Iterable, Mapping
import urllib.parse
import urllib.request

from tooling.acceptance.core.errors import BlockedError
from tooling.acceptance.core.attestation import source_workspace_digest
from tooling.acceptance.core.provisioner import (
    resolve_deployment_environment_path,
    resolve_machine_profile_environment,
)
from tooling.acceptance.core.reset_authority import (
    require_station_reset_authority,
)
from tooling.acceptance.fixtures.chat_reset_targets import (
    bound_reset_target,
    require_reset_lease,
)
from tooling.acceptance.transports.ssh import SshTarget, SshTransport


REPO_ROOT = Path(__file__).resolve().parents[3]
SAFE_RUNTIME_NAME = re.compile(r"^[A-Za-z0-9_.-]+$")
SAFE_ACTOR_ROLE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
APPROVED_DISPOSABLE_STATION_PORT = 18132
PROTECTED_CLEANUP_PORTS = frozenset({4445, 18080})
LOCAL_SOURCE_RUNTIME = "local-source"
GROUP_SFU_SOURCE_REVISION = "b93c1e160770d93179dc5b1c9027567befec5e62"
GROUP_SFU_ADMISSION_CONTRACT = "sid-fence-replay-deny-v1"
RESET_PROFILE_AUTHORIZATION_ENV = "CHAT_ACCEPTANCE_RESET_PROFILE"
RESET_ENVIRONMENTS_AUTHORIZATION_ENV = (
    "CHAT_ACCEPTANCE_RESET_ENVIRONMENTS"
)
RUNTIME_DESCRIPTOR_ENV = "PT_ACCEPTANCE_RUNTIME_DESCRIPTOR"
RUNTIME_DESCRIPTOR_KIND = "acceptance-disposable-runtime-descriptor"
SOCIAL_RELATIONSHIP_PROTO = "domain/social/relationship.proto"
SOCIAL_PROTO_ROOT = REPO_ROOT / "model"
FIXTURE_FRIENDSHIP_CREATED_AT_UNIX = 1788739200
INDEXED_ACTOR_VISIBILITY = 3
CHAT_TABLES = (
    "actor_devices",
    "actor_endpoint_directory_versions",
    "actor_identity_keys",
    "actor_sessions",
    "bot_registration",
    "conversation_attachment_audits",
    "conversation_attachment_grants",
    "conversation_attachment_objects",
    "conversation_attachment_upload_parts",
    "conversation_attachment_uploads",
    "conversation_authority_plans",
    "conversation_command_receipts",
    "conversation_delivery_commitments",
    "conversation_delivery_receipts",
    "conversation_event_projection_grants",
    "conversation_events",
    "conversation_follower_heads",
    "conversation_follower_members",
    "conversation_follower_pending_events",
    "conversation_follower_states",
    "conversation_member_devices",
    "conversation_member_settings",
    "conversation_members",
    "conversation_mls_leave_intents",
    "conversation_read_cursors",
    "conversations",
    "device_queue_items",
    "device_queue_lanes",
    "federated_mls_key_package_claims",
    "federation_delivery_inbox",
    "federation_delivery_outbox",
    "friend_chat_friendships",
    "key_exchange_content_prekey_claim_receipts",
    "key_exchange_content_prekey_pools",
    "key_exchange_content_prekey_publication_receipts",
    "key_exchange_content_prekeys",
    "key_exchange_direct_fetch_receipts",
    "key_exchange_identity_keys",
    "key_exchange_mls_fetch_receipts",
    "key_exchange_one_time_pre_keys",
    "key_exchange_signed_pre_keys",
    "message_publication_receipts",
    "message_publishing_grants",
    "message_publishing_rates",
    "mls_key_packages",
    "notification_unread_counts",
    "notifications",
    "realtime_actor_event_sequences",
    "realtime_events",
    "recovery_actor_heads",
    "recovery_revisions",
    "social_friend_request_commands",
    "social_friend_request_effects",
    "social_friend_requests",
    "social_relationship_projections",
)
# This fixture resets Actor continuity roots and devices. Their signed Social
# history cannot survive that reset under the same preset PTIDs. Production
# root continuity is never reset through this disposable Profile operation.
SIGNED_SOCIAL_TABLES = (
    "social_feed_chains",
    "social_feed_events",
    "social_feed_fanout",
    "social_feed_subscriptions",
    "social_feed_interactions",
    "social_feed_objects",
    "social_feed_reaction_versions",
    "social_feed_interaction_fanout",
    "social_feed_thread_heads",
    "social_feed_thread_entries",
    "social_feed_quarantines",
    "social_public_posts",
)
# Per-actor Agent workspace runtime state. Pinned conversation runtime
# authority references provider configuration versions, so reusing stale
# agent rows across disposable resets wedges the first new turn; reset
# therefore starts the Agent runtime family from the same clean baseline.
# Reference/catalog seed tables (agents, agent_skills, capability manifests)
# are intentionally retained.
AGENT_RUNTIME_TABLES = (
    "agent_bot_inbound_turn",
    "agent_client_capability_commands",
    "agent_client_capability_leases",
    "agent_client_capability_resource_grants",
    "agent_conversations",
    "agent_credential_pool",
    "agent_direct_runs",
    "agent_executor_leases",
    "agent_interrupt_requests",
    "agent_messages",
    "agent_offline_ops",
    "agent_providers",
    "agent_runtime_defaults",
    "agent_capability_operation_commands",
    "agent_capability_operation_events",
    "agent_capability_operation_leases",
    "agent_capability_operation_outbox",
    "agent_capability_operation_event_rejections",
    "agent_threads",
    "agent_turn_artifacts",
    "agent_turn_attempts",
    "agent_turn_events",
    "agent_turn_queue",
    "agent_turn_todos",
    "agent_turn_traces",
    "agent_turns",
    "bot_agent_binding",
)
RETIRED_CHAT_TABLES = (
    "conversation_command_proposals",
    "conversation_follower_applied_events",
    "conversation_follower_buffer",
    "conversation_follower_member_devices",
    "conversation_follower_projection",
    "envelope_idempotency",
    "envelope_inbox",
    "envelope_outbox",
    "federated_endpoint_manifests",
    "friend_chat_friend_requests",
    "messaging_attachment_audit",
    "messaging_attachment_grants",
    "messaging_attachment_objects",
    "messaging_attachment_upload_parts",
    "messaging_attachment_uploads",
    "messaging_authority_plans",
    "messaging_command_receipts",
    "messaging_conversation_member_devices",
    "messaging_conversation_members",
    "messaging_conversations",
    "messaging_endpoint_directory_versions",
    "messaging_event_projection_targets",
    "messaging_events",
    "messaging_federation_inbox",
    "messaging_federation_outbox",
    "messaging_follower_conversations",
    "messaging_follower_event_receipts",
    "messaging_follower_members",
    "messaging_follower_pending_events",
    "messaging_read_cursors",
    "messaging_recovery_revisions",
)


@dataclass(frozen=True)
class FixtureActorRecord:
    ptid: str
    preferred_username: str
    name: str
    summary: str
    icon: str
    image: str
    url: str
    federated_handle: str
    home_station_peer_id: str
    home_station_domain: str
    visibility: int
    locator_seq: int


@dataclass(frozen=True)
class FixtureAcceptedFriendship:
    federation_id: str
    request_id: str
    sender: FixtureActorRecord
    receiver: FixtureActorRecord
    accepted_event_id: str
    accepted_event_hash: bytes
    accepted_event_bytes: bytes


def load_environment_file(path: Path) -> dict[str, str]:
    if not path.exists():
        raise RuntimeError(f"environment file not found: {path}")
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        values[key.strip()] = value.strip().strip("'\"")
    return values


def deploy_environment(name: str) -> dict[str, str]:
    return load_environment_file(
        resolve_deployment_environment_path(name, repo_root=REPO_ROOT)
    )


def active_profile_environment() -> dict[str, str]:
    _, _, _, values = resolve_machine_profile_environment(REPO_ROOT)
    return values


def active_deployment_environment() -> str:
    profile = active_profile_environment()
    environment_name = profile.get("PT_STATION_DEPLOY_ENV", "").strip()
    if not environment_name:
        raise RuntimeError(
            "active profile must define PT_STATION_DEPLOY_ENV for destructive "
            "Chat Acceptance"
        )
    return environment_name


def active_station_url() -> str:
    station_url = active_profile_environment().get(
        "PT_STATION_URL",
        "",
    ).rstrip("/")
    if not station_url:
        raise RuntimeError(
            "active profile must define PT_STATION_URL for Chat Acceptance"
        )
    return station_url


def _local_source_environment(
    station_url: str,
    environment_name: str | None,
) -> dict[str, str] | None:
    parsed_url = urllib.parse.urlparse(station_url)
    # Non-local targets belong to their reviewed deployment, not the active
    # local Profile. Explicit local requests retain the full mismatch check.
    if (
        environment_name != "local"
        and parsed_url.hostname not in {"127.0.0.1", "localhost"}
    ):
        return None
    try:
        profile = active_profile_environment()
    except (BlockedError, RuntimeError):
        return None
    if profile.get("PT_STATION_MODE", "").strip() != "local":
        return None
    profile_name = profile.get("PT_DEV_PROFILE", "").strip()
    expected_url = profile.get("PT_STATION_URL", "").rstrip("/")
    if environment_name not in {None, "", "local", profile_name}:
        return None
    expected = urllib.parse.urlparse(expected_url)
    if (
        not profile_name
        or not expected_url
        or station_url.rstrip("/") != expected_url
        or parsed_url.scheme != "http"
        or parsed_url.hostname not in {"127.0.0.1", "localhost"}
        or parsed_url.port != expected.port
        or parsed_url.path not in {"", "/"}
        or parsed_url.params
        or parsed_url.query
        or parsed_url.fragment
    ):
        raise RuntimeError(
            "Local source Chat Acceptance target mismatch: "
            f"profile={profile_name or 'missing'} station_url={station_url} "
            f"expected_url={expected_url or 'missing'}"
        )
    state_root = Path(profile["PT_MACHINE_WORKSPACE_STATE_ROOT"]).resolve()
    runtime_root = state_root / "runtime" / profile_name
    data_root = (runtime_root / "data").resolve()
    if data_root.parent != runtime_root:
        raise RuntimeError("Local source Chat Acceptance runtime paths escape the bound Profile")
    environment = dict(profile)
    environment.update({
        "PT_ACCEPTANCE_RUNTIME_KIND": LOCAL_SOURCE_RUNTIME,
        "PT_ACCEPTANCE_ENVIRONMENT": profile_name,
        "PT_ACCEPTANCE_STATION_URL": expected_url,
        "PT_ACCEPTANCE_LOCAL_DATA_ROOT": str(data_root),
        "PT_ACCEPTANCE_LOCAL_DATABASE": str(data_root / "station.db"),
        "PT_ACCEPTANCE_LOCAL_RUNTIME_RECORD": str(runtime_root / "station.json"),
        "PT_ACCEPTANCE_LOCAL_CONFIG": str(
            data_root / "station-conf" / "peers-sqlite.yml"
        ),
    })
    return environment


def _deployment_compose_project(environment: dict[str, str]) -> str:
    for key in ("PT_DEPLOY_RESTART_CMD", "PT_DEPLOY_BUILD_CMD"):
        command = environment.get(key, "").strip()
        if not command:
            continue
        tokens = shlex.split(command)
        for index, token in enumerate(tokens):
            if token in {"-p", "--project-name"} and index + 1 < len(tokens):
                project = tokens[index + 1]
                if SAFE_RUNTIME_NAME.fullmatch(project):
                    return project
            if token.startswith("--project-name="):
                project = token.split("=", 1)[1]
                if SAFE_RUNTIME_NAME.fullmatch(project):
                    return project
    raise RuntimeError(
        "Profile-authorized Chat Acceptance reset requires one safe Docker "
        "Compose project in the deployment command"
    )


def _runtime_descriptor_environment(
    station_url: str,
    environment_name: str | None,
) -> dict[str, str] | None:
    raw_path = os.environ.get(RUNTIME_DESCRIPTOR_ENV, "").strip()
    if not raw_path:
        return None
    source_path = Path(raw_path).expanduser()
    if source_path.is_symlink():
        raise RuntimeError("Chat Acceptance runtime descriptor is unavailable")
    path = source_path.resolve()
    if not path.is_file():
        raise RuntimeError("Chat Acceptance runtime descriptor is unavailable")
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RuntimeError(
            "Chat Acceptance runtime descriptor is invalid"
        ) from error
    if not isinstance(payload, dict) or payload.get(
        "artifactKind"
    ) != RUNTIME_DESCRIPTOR_KIND:
        raise RuntimeError(
            "Chat Acceptance runtime descriptor has an invalid artifact kind"
        )
    selected_environment = str(payload.get("environmentName") or "")
    if (
        not SAFE_RUNTIME_NAME.fullmatch(selected_environment)
        or (
            environment_name is not None
            and selected_environment != environment_name
        )
    ):
        raise RuntimeError(
            "Chat Acceptance runtime descriptor environment mismatch"
        )
    run_id = str(payload.get("runId") or "")
    expected_run_id = os.environ.get("PT_ACCEPTANCE_RUN_ID", "").strip()
    if (
        not re.fullmatch(r"[0-9a-f]{16}", run_id)
        or (expected_run_id and payload.get("evidenceRunId") != expected_run_id)
    ):
        raise RuntimeError(
            "Chat Acceptance runtime descriptor run identity mismatch"
        )
    host = str(payload.get("host") or "")
    user = str(payload.get("user") or "")
    expected_station_url = str(payload.get("stationUrl") or "").rstrip("/")
    parsed = urllib.parse.urlparse(expected_station_url)
    compose_project = str(payload.get("composeProject") or "")
    station_service = str(payload.get("stationService") or "")
    station_container = str(payload.get("stationContainer") or "")
    postgres_container = str(payload.get("postgresContainer") or "")
    postgres_volume = str(payload.get("postgresVolume") or "")
    safe_runtime_values = (
        compose_project,
        station_service,
        station_container,
        postgres_container,
        postgres_volume,
    )
    if (
        not host
        or not user
        or parsed.scheme not in {"http", "https"}
        or parsed.hostname != host
        or parsed.port is None
        or parsed.port in PROTECTED_CLEANUP_PORTS
        or parsed.path not in {"", "/"}
        or parsed.params
        or parsed.query
        or parsed.fragment
        or not compose_project.startswith("pt-ncp-")
        or any(
            not SAFE_RUNTIME_NAME.fullmatch(value)
            for value in safe_runtime_values
        )
        or station_container
        != f"{compose_project}-{station_service}-1"
        or postgres_container != f"{compose_project}-postgres-1"
        or postgres_volume != f"{compose_project}_postgres-data"
    ):
        raise RuntimeError(
            "Chat Acceptance runtime descriptor topology is invalid"
        )
    if station_url and station_url.rstrip("/") != expected_station_url:
        raise RuntimeError(
            "Chat Acceptance runtime descriptor Station URL mismatch"
        )
    ssh_port = str(payload.get("sshPort") or "22")
    if not ssh_port.isdecimal() or not 1 <= int(ssh_port) <= 65535:
        raise RuntimeError(
            "Chat Acceptance runtime descriptor SSH port is invalid"
        )
    return {
        "PT_ACCEPTANCE_RUNTIME_KIND": "remote-compose",
        "PT_ACCEPTANCE_DISPOSABLE": "1",
        "PT_ACCEPTANCE_ENVIRONMENT": selected_environment,
        "PT_ACCEPTANCE_STATION_URL": expected_station_url,
        "PT_ACCEPTANCE_COMPOSE_PROJECT": compose_project,
        "PT_ACCEPTANCE_STATION_SERVICE": station_service,
        "PT_ACCEPTANCE_STATION_CONTAINER": station_container,
        "PT_ACCEPTANCE_POSTGRES_CONTAINER": postgres_container,
        "PT_ACCEPTANCE_POSTGRES_VOLUME": postgres_volume,
        "PT_DEPLOY_HOST": host,
        "PT_DEPLOY_USER": user,
        "PT_DEPLOY_PORT": ssh_port,
        "PT_DEPLOY_SSH_PORT": ssh_port,
        "PT_DEPLOY_KNOWN_HOSTS_FILE": str(
            payload.get("knownHostsFile") or ""
        ),
    }


def _authorized_reset_environment(
    station_url: str,
    selected_environment: str,
    environment: dict[str, str],
    *,
    bound_target: dict[str, str] | None,
) -> tuple[str, dict[str, str]] | None:
    configured_profile = os.environ.get(
        RESET_PROFILE_AUTHORIZATION_ENV,
        "",
    ).strip()
    authorized_environments_raw = os.environ.get(
        RESET_ENVIRONMENTS_AUTHORIZATION_ENV,
        "",
    ).strip()
    lease_profile = (
        ""
        if bound_target or configured_profile or authorized_environments_raw
        else machine_lease_reset_profile()
    )
    authorized_profile = (
        bound_target["profile"]
        if bound_target is not None
        else configured_profile or lease_profile
    )
    if bound_target is not None:
        authorized_environments_raw = ""
    if authorized_profile and authorized_environments_raw:
        raise RuntimeError(
            "Chat Acceptance reset requires exactly one authorization mode"
        )
    if not authorized_profile and not authorized_environments_raw:
        return None

    if authorized_profile:
        profile = (
            {
                "PT_DEV_PROFILE": bound_target["profile"],
                "PT_STATION_DEPLOY_ENV": bound_target["environment"],
                "PT_STATION_URL": bound_target["stationUrl"],
            }
            if bound_target is not None
            else active_profile_environment()
        )
        active_profile = profile.get("PT_DEV_PROFILE", "").strip()
        active_environment = profile.get("PT_STATION_DEPLOY_ENV", "").strip()
        active_station = profile.get("PT_STATION_URL", "").rstrip("/")
        requested_station = station_url.rstrip("/") or active_station
        if (
            authorized_profile != active_profile
            or selected_environment != active_environment
            or not active_station
            or requested_station != active_station
        ):
            raise RuntimeError(
                "Profile-authorized Chat Acceptance reset target mismatch: "
                f"authorized_profile={authorized_profile or 'missing'} "
                f"active_profile={active_profile or 'missing'} "
                f"deployment_environment={selected_environment} "
                f"active_environment={active_environment or 'missing'}"
            )
    else:
        authorized_environments = [
            value.strip()
            for value in authorized_environments_raw.split(",")
        ]
        if (
            not authorized_environments
            or any(
                not value or not SAFE_RUNTIME_NAME.fullmatch(value)
                for value in authorized_environments
            )
            or len(set(authorized_environments))
            != len(authorized_environments)
        ):
            raise RuntimeError(
                "Environment-authorized Chat Acceptance reset list is invalid"
            )
        if selected_environment not in authorized_environments:
            raise RuntimeError(
                "Environment-authorized Chat Acceptance reset target mismatch: "
                f"deployment_environment={selected_environment}"
            )
        health_url = environment.get("PT_DEPLOY_HEALTH_URL", "").strip()
        parsed_health = urllib.parse.urlparse(health_url)
        if (
            parsed_health.scheme not in {"http", "https"}
            or not parsed_health.hostname
            or parsed_health.port is None
            or parsed_health.path != "/sub-oss/healthz"
            or parsed_health.params
            or parsed_health.query
            or parsed_health.fragment
            or parsed_health.username
            or parsed_health.password
        ):
            raise RuntimeError(
                "Environment-authorized Chat Acceptance reset health target "
                f"is invalid: deployment_environment={selected_environment}"
            )
        requested_station = station_url.rstrip("/") or (
            f"{parsed_health.scheme}://{parsed_health.netloc}"
        )
        parsed_requested = urllib.parse.urlparse(requested_station)
        if (
            parsed_requested.scheme not in {"http", "https"}
            or parsed_requested.scheme != parsed_health.scheme
            or parsed_requested.hostname != parsed_health.hostname
            or parsed_requested.port != parsed_health.port
            or parsed_requested.path not in {"", "/"}
            or parsed_requested.params
            or parsed_requested.query
            or parsed_requested.fragment
        ):
            raise RuntimeError(
                "Environment-authorized Chat Acceptance reset target mismatch: "
                f"deployment_environment={selected_environment}"
            )

    parsed = urllib.parse.urlparse(requested_station)
    host = environment.get("PT_DEPLOY_HOST", "").strip()
    if (
        parsed.scheme not in {"http", "https"}
        or parsed.hostname != host
        or parsed.path not in {"", "/"}
        or parsed.params
        or parsed.query
        or parsed.fragment
    ):
        raise RuntimeError(
            "Authorized Chat Acceptance reset Station URL does not match "
            "the deployment host"
        )

    compose_project = _deployment_compose_project(environment)
    authorized_environment = {
        **environment,
        "PT_ACCEPTANCE_DISPOSABLE": "1",
        "PT_ACCEPTANCE_STATION_URL": requested_station,
        "PT_ACCEPTANCE_COMPOSE_PROJECT": compose_project,
        "PT_ACCEPTANCE_STATION_CONTAINER": f"{compose_project}-station-1",
        "PT_ACCEPTANCE_POSTGRES_CONTAINER": f"{compose_project}-postgres-1",
        "PT_ACCEPTANCE_POSTGRES_VOLUME": f"{compose_project}_pg_data",
    }
    return requested_station, authorized_environment


def machine_lease_reset_profile() -> str:
    if os.environ.get("PT_MACHINE_LEASE_KIND", "").strip() != "station.reset":
        return ""
    scope = os.environ.get("PT_MACHINE_LEASE_RESET_SCOPE", "").strip()
    resource_id = os.environ.get(
        "PT_MACHINE_LEASE_RESOURCE_ID",
        "",
    ).strip()
    if not scope or scope != resource_id:
        raise RuntimeError("Chat Acceptance reset lease scope is invalid")
    require_station_reset_authority(scope)
    profile = active_profile_environment().get("PT_DEV_PROFILE", "").strip()
    if not profile or profile.lower().endswith("stable"):
        raise RuntimeError(
            "Chat Acceptance reset requires an Agent-resettable Profile"
        )
    return profile


def acceptance_station_environment(
    station_url: str,
    environment_name: str | None = None,
) -> dict[str, str]:
    runtime_environment = _runtime_descriptor_environment(
        station_url,
        environment_name,
    )
    if runtime_environment is not None:
        return runtime_environment
    local_environment = _local_source_environment(
        station_url,
        environment_name,
    )
    if local_environment is not None:
        return local_environment
    bound_target = bound_reset_target(environment_name or "", station_url)
    selected_environment = (
        environment_name
        or (bound_target["environment"] if bound_target is not None else "")
        or active_deployment_environment()
    )
    environment = deploy_environment(selected_environment)
    explicit_authorization = _authorized_reset_environment(
        station_url,
        selected_environment,
        environment,
        bound_target=bound_target,
    )
    if explicit_authorization is not None:
        station_url, environment = explicit_authorization
    host = environment.get("PT_DEPLOY_HOST", "").strip()
    user = environment.get("PT_DEPLOY_USER", "").strip()
    expected_url = environment.get("PT_ACCEPTANCE_STATION_URL", "").rstrip("/")
    parsed_url = urllib.parse.urlparse(station_url)
    expected = urllib.parse.urlparse(expected_url)
    if (
        parsed_url.port in PROTECTED_CLEANUP_PORTS
        and explicit_authorization is None
    ):
        raise RuntimeError(
            "Disposable Chat Acceptance refuses protected cleanup target port: "
            f"{parsed_url.port}"
        )
    if (
        environment.get("PT_ACCEPTANCE_DISPOSABLE", "").strip() != "1"
        or not host
        or not user
        or not expected_url
        or station_url.rstrip("/") != expected_url
        or parsed_url.scheme not in {"http", "https"}
        or parsed_url.scheme != expected.scheme
        or parsed_url.hostname != host
        or parsed_url.hostname != expected.hostname
        or (
            explicit_authorization is None
            and parsed_url.port != APPROVED_DISPOSABLE_STATION_PORT
        )
        or (
            explicit_authorization is None
            and expected.port != APPROVED_DISPOSABLE_STATION_PORT
        )
        or parsed_url.port != expected.port
        or parsed_url.path not in {"", "/"}
        or parsed_url.params
        or parsed_url.query
        or parsed_url.fragment
        or expected.path not in {"", "/"}
        or expected.params
        or expected.query
        or expected.fragment
    ):
        raise RuntimeError(
            "Disposable Chat Acceptance target mismatch: "
            f"environment={selected_environment} station_url={station_url} "
            f"expected_url={expected_url or 'missing'}"
        )
    for key in (
        "PT_ACCEPTANCE_COMPOSE_PROJECT",
        "PT_ACCEPTANCE_STATION_CONTAINER",
        "PT_ACCEPTANCE_POSTGRES_CONTAINER",
        "PT_ACCEPTANCE_POSTGRES_VOLUME",
    ):
        value = environment.get(key, "").strip()
        if not value or not SAFE_RUNTIME_NAME.fullmatch(value):
            raise RuntimeError(
                f"Disposable Chat Acceptance target requires safe {key}"
            )
    environment["PT_ACCEPTANCE_ENVIRONMENT"] = selected_environment
    return environment


def verify_disposable_station_runtime(
    environment: dict[str, str],
    *,
    deadline_monotonic: float | None = None,
    cancellation: threading.Event | None = None,
) -> dict[str, str]:
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        return _verify_local_source_station(environment)
    expected_project = environment["PT_ACCEPTANCE_COMPOSE_PROJECT"]
    expected_volume = environment["PT_ACCEPTANCE_POSTGRES_VOLUME"]
    station_service = environment.get(
        "PT_ACCEPTANCE_STATION_SERVICE",
        "station",
    )
    containers = {
        "station": environment["PT_ACCEPTANCE_STATION_CONTAINER"],
        "postgres": environment["PT_ACCEPTANCE_POSTGRES_CONTAINER"],
    }
    output = _remote_command(
        environment,
        "docker inspect --format '{{json .}}' "
        + " ".join(shlex.quote(container) for container in containers.values()),
        deadline_monotonic=deadline_monotonic,
        cancellation=cancellation,
    )
    try:
        inspections = [json.loads(line) for line in output.splitlines()]
    except json.JSONDecodeError as error:
        raise RuntimeError(
            "Disposable Chat Acceptance container inspect is invalid"
        ) from error
    if len(inspections) != len(containers):
        raise RuntimeError(
            "Disposable Chat Acceptance container inspect is incomplete"
        )
    observed: dict[str, str] = {}
    for (service, container), inspection in zip(
        containers.items(), inspections, strict=True,
    ):
        labels = (
            inspection.get("Config", {}).get("Labels", {})
            if isinstance(inspection, dict)
            else {}
        )
        state = inspection.get("State", {}) if isinstance(inspection, dict) else {}
        if (
            labels.get("com.docker.compose.project") != expected_project
            or labels.get("com.docker.compose.service")
            != (station_service if service == "station" else service)
            or state.get("Running") is not True
        ):
            raise RuntimeError(
                "Disposable Chat Acceptance runtime identity mismatch: "
                f"service={service} container={container}"
            )
        observed[f"{service}Container"] = container

        if service == "postgres":
            volumes = {
                str(mount.get("Name") or "")
                for mount in inspection.get("Mounts", [])
                if isinstance(mount, dict)
                and mount.get("Destination") == "/var/lib/postgresql/data"
            }
            if volumes != {expected_volume}:
                raise RuntimeError(
                    "Disposable Chat Acceptance PostgreSQL volume mismatch: "
                    f"expected={expected_volume} actual={sorted(volumes)}"
                )
            observed["postgresVolume"] = expected_volume
    observed["composeProject"] = expected_project
    observed["environment"] = environment["PT_ACCEPTANCE_ENVIRONMENT"]
    return observed


def _verify_local_source_station(
    environment: dict[str, str],
) -> dict[str, str]:
    profile_name = environment["PT_ACCEPTANCE_ENVIRONMENT"]
    data_root = Path(environment["PT_ACCEPTANCE_LOCAL_DATA_ROOT"]).resolve()
    database = Path(environment["PT_ACCEPTANCE_LOCAL_DATABASE"]).resolve()
    config = Path(environment["PT_ACCEPTANCE_LOCAL_CONFIG"]).resolve()
    runtime_record = Path(environment["PT_ACCEPTANCE_LOCAL_RUNTIME_RECORD"]).resolve()
    profile = active_profile_environment()
    if (
        profile.get("PT_DEV_PROFILE") != profile_name
        or profile.get("PT_STATION_MODE") != "local"
        or profile.get("PT_STATION_URL", "").rstrip("/")
        != environment["PT_ACCEPTANCE_STATION_URL"]
    ):
        raise RuntimeError("Local source Chat Acceptance binding changed")
    runtime_root = (
        Path(profile["PT_MACHINE_WORKSPACE_STATE_ROOT"]).resolve()
        / "runtime" / profile_name
    )
    expected_root = runtime_root / "data"
    if (
        data_root != expected_root
        or database.parent != expected_root
        or config.parent.parent != expected_root
        or runtime_record != runtime_root / "station.json"
    ):
        raise RuntimeError(
            "Local source Chat Acceptance paths escape the active profile"
        )
    if not database.is_file() or not config.is_file() or not runtime_record.is_file():
        raise RuntimeError(
            "Local source Chat Acceptance runtime files are incomplete"
        )
    process_state = subprocess.run(
        ["node", "--input-type=module", "-e",
         "import {inspectManagedProcess} from './tooling/devctl/process-adapter.mjs';"
         "console.log(JSON.stringify(inspectManagedProcess(process.argv[1],'station')));",
         str(runtime_root)],
        cwd=REPO_ROOT, capture_output=True, text=True, check=True, timeout=15,
    )
    managed = json.loads(process_state.stdout)
    record = managed.get("record", {})
    if (
        managed.get("status") != "running"
        or record.get("profile") != profile_name
        or record.get("worktreeId") != REPO_ROOT.name
        or record.get("ports") != [urllib.parse.urlparse(environment["PT_ACCEPTANCE_STATION_URL"]).port]
    ):
        raise RuntimeError("Local source Chat Acceptance managed process ownership mismatch")
    pid = str(record["pid"])
    if os.name == "nt":
        powershell = (
            Path(os.environ.get("SystemRoot", r"C:\Windows"))
            / "System32"
            / "WindowsPowerShell"
            / "v1.0"
            / "powershell.exe"
        )
        script = (
            f"$p=Get-CimInstance Win32_Process -Filter \"ProcessId={pid}\";"
            f"$listener=Get-NetTCPConnection -State Listen -LocalPort "
            f"{urllib.parse.urlparse(environment['PT_ACCEPTANCE_STATION_URL']).port} "
            f"| Where-Object {{$_.OwningProcess -eq {pid}}};"
            "if($null -eq $p -or $null -eq $listener){exit 3};"
            "$p.CommandLine"
        )
        process = subprocess.run(
            [str(powershell), "-NoProfile", "-Command", script],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        command_line = process.stdout.strip()
        if process.returncode != 0 or "peers-sqlite.yml" not in command_line:
            raise RuntimeError(
                "Local source Chat Acceptance process ownership mismatch"
            )
    else:
        command_line = (
            Path("/proc") / pid / "cmdline"
        ).read_bytes().replace(b"\0", b" ").decode("utf-8")
        configs = [
            Path(argument.removeprefix("--config=")).resolve()
            for argument in command_line.split()
            if argument.startswith("--config=")
        ]
        if (
            configs != [config]
            or Path("/proc", pid, "exe").resolve()
            != (expected_root / "station").resolve()
        ):
            raise RuntimeError(
                "Local source Chat Acceptance process ownership mismatch"
            )
    version = _station_version(environment["PT_ACCEPTANCE_STATION_URL"])
    live_commit = str(version.get("build_commit") or "")
    source_commit = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        timeout=15,
        check=True,
    ).stdout.strip()
    if not _commits_match(live_commit, source_commit):
        raise RuntimeError(
            "Local source Chat Acceptance commit mismatch: "
            f"station={live_commit or 'missing'} source={source_commit}"
        )
    workspace_digest = source_workspace_digest(REPO_ROOT)
    if str(version.get("build_workspace_digest") or "") != workspace_digest:
        raise RuntimeError("Local source Chat Acceptance workspace digest mismatch")
    return {
        "environment": profile_name,
        "runtimeKind": LOCAL_SOURCE_RUNTIME,
        "database": str(database),
        "pid": pid,
        "commandLine": command_line,
        "commit": live_commit,
        "workspaceDigest": workspace_digest,
    }


def _commits_match(left: str, right: str) -> bool:
    return bool(left and right) and (left.startswith(right) or right.startswith(left))


def _station_version(station_url: str) -> dict[str, object]:
    with urllib.request.urlopen(
        f"{station_url.rstrip('/')}/app-meta/version",
        timeout=5,
    ) as response:
        value = json.loads(response.read().decode("utf-8"))
    if not isinstance(value, dict):
        raise RuntimeError("Chat Acceptance Station version response is invalid")
    return value


def _remote_transport(environment: dict[str, str]) -> SshTransport:
    host = environment.get("PT_DEPLOY_HOST", "").strip()
    user = environment.get("PT_DEPLOY_USER", "").strip()
    if not host or not user:
        raise RuntimeError(
            "Chat Acceptance deployment must define PT_DEPLOY_HOST and "
            "PT_DEPLOY_USER"
        )
    try:
        port = int(environment.get("PT_DEPLOY_PORT", "22"))
    except ValueError as error:
        raise RuntimeError("PT_DEPLOY_PORT must be a valid SSH port") from error
    return SshTransport(
        SshTarget(
            host=host,
            user=user,
            port=port,
            known_hosts_file=environment.get(
                "PT_DEPLOY_KNOWN_HOSTS_FILE",
                "",
            ).strip(),
        ),
        connection_resource=environment["PT_ACCEPTANCE_ENVIRONMENT"],
    )


def _remaining_command_timeout(
    configured_timeout: float,
    deadline_monotonic: float | None,
    cancellation: threading.Event | None,
) -> float:
    if cancellation is not None and cancellation.is_set():
        raise TimeoutError("Chat native reset command was cancelled")
    if deadline_monotonic is None:
        return configured_timeout
    remaining = deadline_monotonic - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("Chat native reset command exceeded its deadline")
    return min(configured_timeout, remaining)


def _remote_command(
    environment: dict[str, str],
    command: str,
    *,
    deadline_monotonic: float | None = None,
    cancellation: threading.Event | None = None,
) -> str:
    result = _remote_transport(environment).run_argv(
        ["sh", "-lc", command],
        timeout=_remaining_command_timeout(
            30,
            deadline_monotonic,
            cancellation,
        ),
        check=True,
    )
    _remaining_command_timeout(
        30,
        deadline_monotonic,
        cancellation,
    )
    return result.stdout.strip()


def _sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _sql_bytes(value: bytes) -> str:
    return f"decode('{value.hex()}', 'hex')"


def _textproto_string(value: str) -> str:
    return json.dumps(value)


def _textproto_bytes(value: bytes) -> str:
    return '"' + "".join(f"\\x{byte:02x}" for byte in value) + '"'


def _actor_ref_text(actor: FixtureActorRecord) -> str:
    account = actor.federated_handle.removeprefix("@")
    return "\n".join(
        (
            f"ptid: {_textproto_string(actor.ptid)}",
            f"acct: {_textproto_string(account)}",
            "kind: ACTOR_KIND_PERSON",
        )
    )


def _encode_social_proto(message_name: str, text: str) -> bytes:
    protoc = shutil.which("protoc")
    if protoc is None:
        raise RuntimeError(
            "canonical Social fixture generation requires protoc"
        )
    result = subprocess.run(
        [
            protoc,
            "--proto_path=.",
            f"--encode={message_name}",
            SOCIAL_RELATIONSHIP_PROTO,
        ],
        cwd=SOCIAL_PROTO_ROOT,
        input=text.encode("utf-8"),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=15,
        check=False,
    )
    if result.returncode != 0:
        detail = result.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(
            "canonical Social fixture protobuf encoding failed"
            + (f": {detail}" if detail else "")
        )
    return result.stdout


def _friend_request_event_text(
    *,
    event_id: str,
    request_id: str,
    command_id: str,
    authority_station_peer_id: str,
    state: str,
    sender: FixtureActorRecord,
    receiver: FixtureActorRecord,
    sequence: int,
    committed_at_unix: int,
    federation_id: str,
    previous_hash: bytes = b"",
    event_hash: bytes = b"",
) -> str:
    fields = [
        f"event_id: {_textproto_string(event_id)}",
        f"request_id: {_textproto_string(request_id)}",
        f"command_id: {_textproto_string(command_id)}",
        (
            "authority_station_peer_id: "
            f"{_textproto_string(authority_station_peer_id)}"
        ),
        f"state: {state}",
        "sender {\n" + _actor_ref_text(sender) + "\n}",
        "receiver {\n" + _actor_ref_text(receiver) + "\n}",
        (
            "sender_home_station_peer_id: "
            f"{_textproto_string(sender.home_station_peer_id)}"
        ),
        (
            "receiver_home_station_peer_id: "
            f"{_textproto_string(receiver.home_station_peer_id)}"
        ),
        f"sequence: {sequence}",
        f"committed_at {{ seconds: {committed_at_unix} }}",
    ]
    if previous_hash:
        fields.append(f"previous_hash: {_textproto_bytes(previous_hash)}")
    if event_hash:
        fields.append(f"event_hash: {_textproto_bytes(event_hash)}")
    fields.append(f"federation_id: {_textproto_string(federation_id)}")
    return "\n".join(fields) + "\n"


def fixture_federation_id_from_station_ids(
    home_station_peer_ids: Iterable[str],
) -> str:
    station_ids = sorted(
        {
            station_id.strip()
            for station_id in home_station_peer_ids
            if station_id.strip()
        }
    )
    if not station_ids:
        raise RuntimeError("Chat fixture Federation requires a Home Station")
    identity = hashlib.sha256("\x00".join(station_ids).encode("utf-8")).hexdigest()
    return f"fed_chat_{identity[:20]}"


def fixture_federation_id(actors: Iterable[FixtureActorRecord]) -> str:
    return fixture_federation_id_from_station_ids(
        actor.home_station_peer_id for actor in actors
    )


def seed_federation_context(
    station_url: str,
    environment_name: str,
    local_station_peer_id: str,
    federation_members: Iterable[FixtureActorRecord],
) -> str:
    environment = acceptance_station_environment(station_url, environment_name)
    verify_disposable_station_runtime(environment)
    members = tuple(federation_members)
    if not members:
        raise RuntimeError("Chat fixture Federation requires actors")
    local_station_peer_id = local_station_peer_id.strip()
    if local_station_peer_id not in {
        member.home_station_peer_id for member in members
    }:
        raise RuntimeError("Chat fixture local Station is outside the Federation")
    federation_id = fixture_federation_id(members)
    federation_owner = min(members, key=lambda member: member.ptid)
    members_by_station = {
        member.home_station_peer_id: member
        for member in members
    }
    local_scheme = urllib.parse.urlparse(station_url).scheme
    station_urls = {
        station_peer_id: (
            station_url.rstrip("/")
            if station_peer_id == local_station_peer_id
            else f"{local_scheme}://{member.home_station_domain}"
        )
        for station_peer_id, member in members_by_station.items()
    }
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") != LOCAL_SOURCE_RUNTIME:
        memberships = ",\n".join(
            f"""(
    {_sql_literal(federation_id)},
    {_sql_literal(member.home_station_peer_id)},
    {_sql_literal(member.home_station_domain)},
    {_sql_literal(station_urls[member.home_station_peer_id])},
    {_sql_literal(
        "founder"
        if member.home_station_peer_id
        == federation_owner.home_station_peer_id
        else "member_station"
    )},
    'active',
    to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
    ''
  )"""
            for member in members_by_station.values()
        )
        sql = f"""
BEGIN;
INSERT INTO federation (
  federation_id, name, description, status, policy_type,
  sequencer_station_peer_id, genesis_hash, head_hash, head_seq,
  created_by_actor_ptid, created_by_station_peer_id, created_at, updated_at
) VALUES (
  {_sql_literal(federation_id)},
  'chat-native-acceptance',
  '',
  'active',
  'single_admin',
  {_sql_literal(federation_owner.home_station_peer_id)},
  {_sql_bytes(bytes(32))},
  {_sql_bytes(bytes(32))},
  0,
  {_sql_literal(federation_owner.ptid)},
  {_sql_literal(federation_owner.home_station_peer_id)},
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX})
)
ON CONFLICT (federation_id) DO UPDATE SET
  status = EXCLUDED.status,
  sequencer_station_peer_id = EXCLUDED.sequencer_station_peer_id,
  created_by_actor_ptid = EXCLUDED.created_by_actor_ptid,
  created_by_station_peer_id = EXCLUDED.created_by_station_peer_id,
  updated_at = EXCLUDED.updated_at;
INSERT INTO federation_station_membership (
  federation_id, station_peer_id, station_name, station_url, role,
  status, joined_at, approved_by_event_id
) VALUES
  {memberships}
ON CONFLICT (federation_id, station_peer_id) DO UPDATE SET
  station_name = EXCLUDED.station_name,
  station_url = EXCLUDED.station_url,
  role = EXCLUDED.role,
  status = EXCLUDED.status;
COMMIT;
"""
        _remote_psql(environment, sql)
        return federation_id

    created_at = time.strftime(
        "%Y-%m-%d %H:%M:%S+00:00",
        time.gmtime(FIXTURE_FRIENDSHIP_CREATED_AT_UNIX),
    )
    database = environment["PT_ACCEPTANCE_LOCAL_DATABASE"]
    with closing(sqlite3.connect(database, timeout=10)) as connection:
        connection.execute("PRAGMA busy_timeout = 10000")
        connection.execute("BEGIN IMMEDIATE")
        try:
            connection.execute(
                """
INSERT INTO federation (
  federation_id, name, description, status, policy_type,
  sequencer_station_peer_id, genesis_hash, head_hash, head_seq,
  created_by_actor_ptid, created_by_station_peer_id, created_at, updated_at
) VALUES (?, ?, '', 'active', 'single_admin', ?, ?, ?, 0, ?, ?, ?, ?)
ON CONFLICT (federation_id) DO UPDATE SET
  status = excluded.status,
  sequencer_station_peer_id = excluded.sequencer_station_peer_id,
  created_by_actor_ptid = excluded.created_by_actor_ptid,
  created_by_station_peer_id = excluded.created_by_station_peer_id,
  updated_at = excluded.updated_at
""",
                (
                    federation_id,
                    "chat-native-acceptance",
                    federation_owner.home_station_peer_id,
                    bytes(32),
                    bytes(32),
                    federation_owner.ptid,
                    federation_owner.home_station_peer_id,
                    created_at,
                    created_at,
                ),
            )
            connection.executemany(
                """
INSERT INTO federation_station_membership (
  federation_id, station_peer_id, station_name, station_url, role,
  status, joined_at, approved_by_event_id
) VALUES (?, ?, ?, ?, ?, 'active', ?, '')
ON CONFLICT (federation_id, station_peer_id) DO UPDATE SET
  station_name = excluded.station_name,
  station_url = excluded.station_url,
  role = excluded.role,
  status = excluded.status
""",
                [
                    (
                        federation_id,
                        member.home_station_peer_id,
                        member.home_station_domain,
                        station_urls[member.home_station_peer_id],
                        (
                            "founder"
                            if member.home_station_peer_id
                            == federation_owner.home_station_peer_id
                            else "member_station"
                        ),
                        created_at,
                    )
                    for member in members_by_station.values()
                ],
            )
            connection.commit()
        except BaseException:
            connection.rollback()
            raise
    return federation_id


def purge_federation_context(
    station_url: str,
    federation_id: str,
    environment_name: str | None = None,
) -> None:
    """Remove a disposable seeded Federation from one Station database."""
    environment = acceptance_station_environment(station_url, environment_name)
    verify_disposable_station_runtime(environment)
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") != LOCAL_SOURCE_RUNTIME:
        sql = f"""
BEGIN;
DELETE FROM federation_station_membership
WHERE federation_id = {_sql_literal(federation_id)};
DELETE FROM federation
WHERE federation_id = {_sql_literal(federation_id)};
COMMIT;
"""
        _remote_psql(environment, sql)
        return

    database = environment["PT_ACCEPTANCE_LOCAL_DATABASE"]
    with closing(sqlite3.connect(database, timeout=10)) as connection:
        connection.execute("PRAGMA busy_timeout = 10000")
        connection.execute("BEGIN IMMEDIATE")
        try:
            connection.execute(
                "DELETE FROM federation_station_membership WHERE federation_id = ?",
                (federation_id,),
            )
            connection.execute(
                "DELETE FROM federation WHERE federation_id = ?",
                (federation_id,),
            )
            connection.commit()
        except BaseException:
            connection.rollback()
            raise


def _accepted_friendship(
    actor: FixtureActorRecord,
    peer: FixtureActorRecord,
    federation_id: str,
) -> FixtureAcceptedFriendship:
    sender, receiver = sorted((actor, peer), key=lambda item: item.ptid)
    identity = hashlib.sha256(
        (sender.ptid + "\x00" + receiver.ptid).encode("utf-8")
    ).hexdigest()
    request_id = f"acceptance-cross-{identity[:24]}"
    pending_event_id = f"friend-request-event:{request_id}:1"
    accepted_event_id = f"friend-request-event:{request_id}:2"

    pending_without_hash = _encode_social_proto(
        "peers_touch.model.social.v1.FriendRequestEvent",
        _friend_request_event_text(
            event_id=pending_event_id,
            request_id=request_id,
            command_id=f"acceptance-cross-send-{identity[:24]}",
            authority_station_peer_id=receiver.home_station_peer_id,
            state="FRIEND_REQUEST_STATE_PENDING",
            sender=sender,
            receiver=receiver,
            sequence=1,
            committed_at_unix=FIXTURE_FRIENDSHIP_CREATED_AT_UNIX,
            federation_id=federation_id,
        ),
    )
    pending_hash = hashlib.sha256(pending_without_hash).digest()
    accepted_without_hash = _encode_social_proto(
        "peers_touch.model.social.v1.FriendRequestEvent",
        _friend_request_event_text(
            event_id=accepted_event_id,
            request_id=request_id,
            command_id=f"acceptance-cross-accept-{identity[:24]}",
            authority_station_peer_id=receiver.home_station_peer_id,
            state="FRIEND_REQUEST_STATE_ACCEPTED",
            sender=sender,
            receiver=receiver,
            sequence=2,
            committed_at_unix=FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1,
            federation_id=federation_id,
            previous_hash=pending_hash,
        ),
    )
    accepted_hash = hashlib.sha256(accepted_without_hash).digest()
    accepted_event = _encode_social_proto(
        "peers_touch.model.social.v1.FriendRequestEvent",
        _friend_request_event_text(
            event_id=accepted_event_id,
            request_id=request_id,
            command_id=f"acceptance-cross-accept-{identity[:24]}",
            authority_station_peer_id=receiver.home_station_peer_id,
            state="FRIEND_REQUEST_STATE_ACCEPTED",
            sender=sender,
            receiver=receiver,
            sequence=2,
            committed_at_unix=FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1,
            federation_id=federation_id,
            previous_hash=pending_hash,
            event_hash=accepted_hash,
        ),
    )
    return FixtureAcceptedFriendship(
        federation_id=federation_id,
        request_id=request_id,
        sender=sender,
        receiver=receiver,
        accepted_event_id=accepted_event_id,
        accepted_event_hash=accepted_hash,
        accepted_event_bytes=accepted_event,
    )


def _remote_psql(environment: dict[str, str], sql: str) -> str:
    container = environment["PT_ACCEPTANCE_POSTGRES_CONTAINER"]
    remote = (
        f"docker exec -i {container} sh -lc "
        "'psql -At -v ON_ERROR_STOP=1 -U \"$POSTGRES_USER\" "
        "-d \"$POSTGRES_DB\"'"
    )
    result = _remote_transport(environment).run_argv(
        ["sh", "-lc", remote],
        timeout=30,
        check=True,
        input_text=sql,
    )
    return result.stdout.strip()


def duplicate_acceptance_queue_delivery(
    station_url: str,
    source_item_id: str,
    recipient_ptid: str,
    recipient_device_id: str,
    *,
    deployment_environment: str = "",
) -> dict[str, object]:
    require_reset_lease()
    if not source_item_id or not recipient_ptid or not recipient_device_id:
        raise RuntimeError("queue replay requires source item and recipient endpoint")

    environment = acceptance_station_environment(
        station_url,
        deployment_environment or None,
    )
    verify_disposable_station_runtime(environment)
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        database = environment["PT_ACCEPTANCE_LOCAL_DATABASE"]
        duplicate_item_id = hashlib.sha256(
            f"{source_item_id}:{time.time_ns()}".encode("utf-8")
        ).hexdigest()[:32]
        with closing(sqlite3.connect(database, timeout=10)) as connection:
            connection.row_factory = sqlite3.Row
            connection.execute("BEGIN IMMEDIATE")
            source_row = connection.execute(
                """
SELECT event_id, event_sequence, conversation_id, payload_type,
       opaque_payload, payload_sha256, state, expires_at
FROM device_queue_items
WHERE item_id = ? AND recipient_ptid = ? AND recipient_device_id = ?
""",
                (source_item_id, recipient_ptid, recipient_device_id),
            ).fetchone()
            if source_row is None:
                raise RuntimeError("queue replay source item is unavailable")
            if source_row["state"] != 5:
                raise RuntimeError("queue replay source item is not ACKED")
            lane_row = connection.execute(
                """
SELECT next_sequence
FROM device_queue_lanes
WHERE recipient_ptid = ? AND recipient_device_id = ?
""",
                (recipient_ptid, recipient_device_id),
            ).fetchone()
            if lane_row is None:
                raise RuntimeError("queue replay recipient lane is unavailable")
            lane_sequence = int(lane_row["next_sequence"]) + 1
            connection.execute(
                """
INSERT INTO device_queue_items (
  item_id, recipient_ptid, recipient_device_id, lane_sequence,
  idempotency_key, event_id, event_sequence, conversation_id,
  payload_type, opaque_payload, payload_sha256, state, attempt_count,
  lease_consumer_id, lease_consumer_epoch, lease_expires_at,
  first_queued_at, next_attempt_at, expires_at, consumed_at, acked_at,
  consumption_receipt_id, last_error_code, last_reject_consumer_epoch
) VALUES (
  ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, '', 0, NULL,
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, NULL, NULL, NULL,
  '', 0
)
""",
                (
                    duplicate_item_id,
                    recipient_ptid,
                    recipient_device_id,
                    lane_sequence,
                    duplicate_item_id,
                    source_row["event_id"],
                    source_row["event_sequence"],
                    source_row["conversation_id"],
                    source_row["payload_type"],
                    source_row["opaque_payload"],
                    source_row["payload_sha256"],
                    source_row["expires_at"],
                ),
            )
            updated = connection.execute(
                """
UPDATE device_queue_lanes
SET next_sequence = ?
WHERE recipient_ptid = ? AND recipient_device_id = ?
""",
                (lane_sequence, recipient_ptid, recipient_device_id),
            ).rowcount
            if updated != 1:
                raise RuntimeError("queue replay recipient lane update failed")
            connection.commit()
        return {
            "sourceItemId": source_item_id,
            "duplicateItemId": duplicate_item_id,
            "eventId": source_row["event_id"],
            "laneSequence": lane_sequence,
            "payloadSha256": bytes(
                source_row["payload_sha256"] or b""
            ).hex(),
            "state": 1,
        }
    source = _sql_literal(source_item_id)
    ptid = _sql_literal(recipient_ptid)
    device = _sql_literal(recipient_device_id)
    sql = f"""
BEGIN;
DO $acceptance$
DECLARE
  source_row device_queue_items%ROWTYPE;
  lane_row device_queue_lanes%ROWTYPE;
  duplicate_item_id text;
BEGIN
  SELECT * INTO STRICT source_row
  FROM device_queue_items
  WHERE item_id = {source}
    AND recipient_ptid = {ptid}
    AND recipient_device_id = {device}
  FOR UPDATE;
  IF source_row.state <> 5 THEN
    RAISE EXCEPTION 'source queue item is not ACKED';
  END IF;

  SELECT * INTO STRICT lane_row
  FROM device_queue_lanes
  WHERE recipient_ptid = {ptid}
    AND recipient_device_id = {device}
  FOR UPDATE;

  duplicate_item_id := md5(
    source_row.item_id || ':' || clock_timestamp()::text
  );
  INSERT INTO device_queue_items (
    item_id, recipient_ptid, recipient_device_id, lane_sequence,
    idempotency_key, event_id, event_sequence, conversation_id, payload_type,
    opaque_payload, payload_sha256, state, attempt_count,
    lease_consumer_id, lease_consumer_epoch, lease_expires_at,
    first_queued_at, next_attempt_at, expires_at, consumed_at,
    acked_at, last_error_code
  ) VALUES (
    duplicate_item_id, source_row.recipient_ptid,
    source_row.recipient_device_id, lane_row.next_sequence + 1,
    duplicate_item_id, source_row.event_id, source_row.event_sequence,
    source_row.conversation_id,
    source_row.payload_type, source_row.opaque_payload,
    source_row.payload_sha256, 1, 0, '', 0, NULL,
    clock_timestamp(), clock_timestamp(), source_row.expires_at,
    NULL, NULL, ''
  );
  UPDATE device_queue_lanes
  SET next_sequence = next_sequence + 1
  WHERE recipient_ptid = {ptid}
    AND recipient_device_id = {device};
END
$acceptance$;
SELECT json_build_object(
  'sourceItemId', source.item_id,
  'duplicateItemId', duplicate.item_id,
  'eventId', duplicate.event_id,
  'laneSequence', duplicate.lane_sequence,
  'payloadSha256', encode(duplicate.payload_sha256, 'hex'),
  'state', duplicate.state
)
FROM device_queue_items source
JOIN device_queue_items duplicate
  ON duplicate.event_id = source.event_id
 AND duplicate.recipient_ptid = source.recipient_ptid
 AND duplicate.recipient_device_id = source.recipient_device_id
 AND duplicate.item_id <> source.item_id
WHERE source.item_id = {source}
ORDER BY duplicate.lane_sequence DESC
LIMIT 1;
COMMIT;
"""
    output = _remote_psql(environment, sql)
    lines = [
        line
        for line in output.splitlines()
        if line.strip().startswith("{")
    ]
    if not lines:
        raise RuntimeError("queue replay fault injection returned no evidence")
    value = json.loads(lines[-1])
    if not isinstance(value, dict):
        raise RuntimeError("queue replay fault injection evidence is invalid")
    return value


def read_fixture_actor(
    station_url: str,
    environment_name: str,
    account_email: str,
) -> FixtureActorRecord:
    return read_fixture_actors(
        station_url, environment_name, (account_email,),
    )[account_email]


def read_fixture_actors(
    station_url: str,
    environment_name: str,
    account_emails: Iterable[str],
) -> dict[str, FixtureActorRecord]:
    accounts = tuple(dict.fromkeys(account_emails))
    if not accounts or any(not account for account in accounts):
        raise RuntimeError("Chat fixture actor read requires non-empty accounts")
    environment = acceptance_station_environment(
        station_url,
        environment_name,
    )
    verify_disposable_station_runtime(environment)
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        with closing(sqlite3.connect(
            environment["PT_ACCEPTANCE_LOCAL_DATABASE"],
            timeout=10,
        )) as connection:
            connection.row_factory = sqlite3.Row
            rows = connection.execute(
                f"""
SELECT
  email AS accountEmail,
  ptid,
  preferred_username AS preferredUsername,
  name,
  summary,
  icon,
  image,
  url,
  federated_handle AS federatedHandle,
  home_station_peer_id AS homeStationPeerId,
  home_station_domain AS homeStationDomain,
  visibility,
  locator_seq AS locatorSeq
FROM touch_actor
WHERE email IN ({", ".join("?" for _ in accounts)})
  AND origin = 'local'
""",
                accounts,
            ).fetchall()
        values = [dict(row) for row in rows]
    else:
        output = _remote_psql(
            environment,
            f"""
SELECT json_build_object(
  'accountEmail', email,
  'ptid', ptid,
  'preferredUsername', preferred_username,
  'name', name,
  'summary', summary,
  'icon', icon,
  'image', image,
  'url', url,
  'federatedHandle', federated_handle,
  'homeStationPeerId', home_station_peer_id,
  'homeStationDomain', home_station_domain,
  'visibility', visibility,
  'locatorSeq', locator_seq
)
FROM touch_actor
WHERE email IN ({", ".join(_sql_literal(account) for account in accounts)})
  AND origin = 'local';
""",
        )
        values = [
            json.loads(line) for line in output.splitlines()
            if line.strip().startswith("{")
        ]
    records: dict[str, FixtureActorRecord] = {}
    for value in values:
        if not isinstance(value, dict):
            raise RuntimeError("Chat fixture actor projection is invalid")
        account = str(value.get("accountEmail") or "")
        if account not in accounts or account in records:
            raise RuntimeError(
                "Chat fixture requires exactly one local actor for "
                f"account={account or 'unknown'}"
            )
        records[account] = _fixture_actor_record(value, account)
    missing = set(accounts) - records.keys()
    if missing:
        raise RuntimeError(
            "Chat fixture requires exactly one local actor for "
            f"account={sorted(missing)[0]}"
        )
    return {account: records[account] for account in accounts}


def _fixture_actor_record(
    value: dict[str, object],
    account_email: str,
) -> FixtureActorRecord:
    record = FixtureActorRecord(
        ptid=str(value.get("ptid") or ""),
        preferred_username=str(value.get("preferredUsername") or ""),
        name=str(value.get("name") or ""),
        summary=str(value.get("summary") or ""),
        icon=str(value.get("icon") or ""),
        image=str(value.get("image") or ""),
        url=str(value.get("url") or ""),
        federated_handle=str(value.get("federatedHandle") or ""),
        home_station_peer_id=str(value.get("homeStationPeerId") or ""),
        home_station_domain=str(value.get("homeStationDomain") or ""),
        visibility=int(value.get("visibility") or 0),
        locator_seq=int(value.get("locatorSeq") or 0),
    )
    if (
        not record.ptid.startswith("ptid:")
        or not record.preferred_username
        or not record.federated_handle.startswith("@")
        or not record.home_station_peer_id
        or not record.home_station_domain
    ):
        raise RuntimeError(
            f"Chat fixture actor identity is incomplete for account={account_email}"
        )
    return record


def seed_run_actor_avatars(
    station_url: str,
    environment_name: str,
    avatars: Mapping[str, tuple[str, str]],
) -> None:
    """Initialize only unconfigured profiles of accounts created by a Suite."""
    if not avatars or any(
        re.fullmatch(r"sc-[a-z-]+-[0-9a-f]{10}@testnet\.local", account) is None
        or not ptid.startswith("ptid:")
        or not avatar.startswith("data:image/svg+xml;base64,")
        for account, (ptid, avatar) in avatars.items()
    ):
        raise RuntimeError("Run avatar fixture scope is invalid")
    environment = acceptance_station_environment(station_url, environment_name)
    verify_disposable_station_runtime(environment)
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        raise RuntimeError("Run avatar fixture requires the reviewed remote Station")
    statements = []
    for account, (ptid, avatar) in avatars.items():
        statements.append(f"""
DO $fixture$
DECLARE
  fixture_actor_id bigint;
BEGIN
  UPDATE touch_actor SET icon = {_sql_literal(avatar)}, updated_at = now()
  WHERE email = {_sql_literal(account)} AND ptid = {_sql_literal(ptid)}
    AND origin = 'local' AND COALESCE(icon, '') = ''
  RETURNING id INTO fixture_actor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Run avatar target is absent or already configured';
  END IF;
  INSERT INTO touch_actor_meta
    (actor_id, profile_revision, created_at, updated_at)
  VALUES (fixture_actor_id, 2, now(), now())
  ON CONFLICT (actor_id) DO UPDATE SET
    profile_revision = GREATEST(touch_actor_meta.profile_revision, 1) + 1,
    updated_at = now();
END $fixture$;
""")
    _remote_psql(environment, "BEGIN;\n" + "\n".join(statements) + "\nCOMMIT;")


def seed_bound_contact(
    station_url: str,
    environment_name: str,
    actor: FixtureActorRecord,
    peer: FixtureActorRecord,
    federation_members: Iterable[FixtureActorRecord],
) -> None:
    """Seed a single contact pair through the canonical plural owner."""
    seed_bound_contacts(
        station_url,
        environment_name,
        ((actor, peer),),
        federation_members,
    )


def seed_bound_contacts(
    station_url: str,
    environment_name: str,
    contacts: Iterable[tuple[FixtureActorRecord, FixtureActorRecord]],
    federation_members: Iterable[FixtureActorRecord],
) -> None:
    environment = acceptance_station_environment(station_url, environment_name)
    verify_disposable_station_runtime(environment)
    members = tuple(federation_members)
    pairs = tuple(contacts)
    if not members:
        raise RuntimeError("Chat fixture Federation requires actors")
    if not pairs:
        raise RuntimeError("Chat fixture contacts require actor pairs")
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        for actor, peer in pairs:
            seed_same_station_contact(
                station_url,
                environment_name,
                actor,
                peer,
                members,
            )
        return
    statements = [
        _bound_contact_sql(station_url, actor, peer, members)
        for actor, peer in pairs
    ]
    _remote_psql(environment, "BEGIN;\n" + "\n".join(statements) + "\nCOMMIT;")


def _bound_contact_sql(
    station_url: str,
    actor: FixtureActorRecord,
    peer: FixtureActorRecord,
    members: tuple[FixtureActorRecord, ...],
) -> str:
    """Return one canonical contact's writes and readback assertions."""
    federation_owner = min(members, key=lambda member: member.ptid)
    friendship = _accepted_friendship(
        actor,
        peer,
        fixture_federation_id(members),
    )
    sender_ref = _encode_social_proto(
        "peers_touch.model.actor.v1.ActorRef",
        _actor_ref_text(friendship.sender),
    )
    receiver_ref = _encode_social_proto(
        "peers_touch.model.actor.v1.ActorRef",
        _actor_ref_text(friendship.receiver),
    )
    local_scheme = urllib.parse.urlparse(station_url).scheme
    station_urls = {
        member.home_station_peer_id: (
            station_url.rstrip("/")
            if member.home_station_peer_id == actor.home_station_peer_id
            else f"{local_scheme}://{member.home_station_domain}"
        )
        for member in members
    }
    members_by_station = {
        member.home_station_peer_id: member
        for member in members
    }
    memberships = ",\n".join(
        f"""(
    {_sql_literal(friendship.federation_id)},
    {_sql_literal(member.home_station_peer_id)},
    {_sql_literal(member.home_station_domain)},
    {_sql_literal(station_urls[member.home_station_peer_id])},
    {_sql_literal(
        "founder"
        if member.home_station_peer_id
        == federation_owner.home_station_peer_id
        else "member_station"
    )},
    'active',
    to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
    ''
  )"""
        for member in members_by_station.values()
    )
    membership_station_ids = ",\n      ".join(
        _sql_literal(station_id)
        for station_id in members_by_station
    )
    peer_is_remote = (
        peer.home_station_peer_id != actor.home_station_peer_id
    )
    peer_projection = ""
    peer_projection_check = f"""
  SELECT count(*) INTO peer_actor_count
  FROM touch_actor
  WHERE ptid = {_sql_literal(peer.ptid)}
    AND origin = 'local';
  IF peer_actor_count <> 1 THEN
    RAISE EXCEPTION 'same-Station peer Actor projection is incomplete';
  END IF;
"""
    if peer_is_remote:
        peer_projection = f"""
INSERT INTO touch_actor (
  id,
  ptid,
  namespace,
  preferred_username,
  name,
  type,
  summary,
  icon,
  image,
  email,
  password_hash,
  kind,
  url,
  federated_handle,
  home_station_peer_id,
  home_station_domain,
  origin,
  visibility,
  locator_seq,
  cached_until_unix_ms,
  created_at,
  updated_at
) VALUES (
  (SELECT coalesce(max(id), 0) + 1 FROM touch_actor),
  {_sql_literal(peer.ptid)},
  'peers',
  {_sql_literal(peer.federated_handle)},
  {_sql_literal(peer.name)},
  'Person',
  {_sql_literal(peer.summary)},
  {_sql_literal(peer.icon)},
  {_sql_literal(peer.image)},
  {_sql_literal("remote+" + peer.federated_handle)},
  'remote-cached',
  'p',
  {_sql_literal(peer.url)},
  {_sql_literal(peer.federated_handle)},
  {_sql_literal(peer.home_station_peer_id)},
  {_sql_literal(peer.home_station_domain)},
  'remote_cached',
  {peer.visibility},
  {peer.locator_seq},
  (extract(epoch FROM clock_timestamp() + interval '1 hour') * 1000)::bigint,
  clock_timestamp(),
  clock_timestamp()
)
ON CONFLICT (federated_handle) DO UPDATE SET
  ptid = EXCLUDED.ptid,
  namespace = EXCLUDED.namespace,
  preferred_username = EXCLUDED.preferred_username,
  name = EXCLUDED.name,
  type = EXCLUDED.type,
  summary = EXCLUDED.summary,
  icon = EXCLUDED.icon,
  image = EXCLUDED.image,
  email = EXCLUDED.email,
  password_hash = EXCLUDED.password_hash,
  kind = EXCLUDED.kind,
  url = EXCLUDED.url,
  home_station_peer_id = EXCLUDED.home_station_peer_id,
  home_station_domain = EXCLUDED.home_station_domain,
  visibility = EXCLUDED.visibility,
  locator_seq = EXCLUDED.locator_seq,
  cached_until_unix_ms = EXCLUDED.cached_until_unix_ms,
  updated_at = EXCLUDED.updated_at
WHERE touch_actor.origin = 'remote_cached'
  AND touch_actor.ptid = EXCLUDED.ptid;
"""
        peer_projection_check = f"""
  SELECT count(*) INTO peer_actor_count
  FROM touch_actor
  WHERE ptid = {_sql_literal(peer.ptid)}
    AND federated_handle = {_sql_literal(peer.federated_handle)}
    AND home_station_peer_id = {_sql_literal(peer.home_station_peer_id)}
    AND origin = 'remote_cached';
  IF peer_actor_count <> 1 THEN
    RAISE EXCEPTION 'cross-Station remote Actor projection is incomplete';
  END IF;
"""
    return f"""
INSERT INTO federation (
  federation_id,
  name,
  description,
  status,
  policy_type,
  sequencer_station_peer_id,
  genesis_hash,
  head_hash,
  head_seq,
  created_by_actor_ptid,
  created_by_station_peer_id,
  created_at,
  updated_at
) VALUES (
  {_sql_literal(friendship.federation_id)},
  'chat-native-acceptance',
  '',
  'active',
  'single_admin',
  {_sql_literal(federation_owner.home_station_peer_id)},
  {_sql_bytes(bytes(32))},
  {_sql_bytes(bytes(32))},
  0,
  {_sql_literal(federation_owner.ptid)},
  {_sql_literal(federation_owner.home_station_peer_id)},
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX})
)
ON CONFLICT (federation_id) DO UPDATE SET
  status = EXCLUDED.status,
  sequencer_station_peer_id = EXCLUDED.sequencer_station_peer_id,
  created_by_actor_ptid = EXCLUDED.created_by_actor_ptid,
  created_by_station_peer_id = EXCLUDED.created_by_station_peer_id,
  updated_at = EXCLUDED.updated_at;
INSERT INTO federation_station_membership (
  federation_id,
  station_peer_id,
  station_name,
  station_url,
  role,
  status,
  joined_at,
  approved_by_event_id
) VALUES
  {memberships}
ON CONFLICT (federation_id, station_peer_id) DO UPDATE SET
  station_name = EXCLUDED.station_name,
  station_url = EXCLUDED.station_url,
  role = EXCLUDED.role,
  status = EXCLUDED.status;
LOCK TABLE touch_actor IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE follows IN SHARE ROW EXCLUSIVE MODE;
{peer_projection}
WITH actor_pair AS (
  SELECT
    actor.id AS actor_id,
    peer.id AS peer_id
  FROM touch_actor AS actor
  JOIN touch_actor AS peer
    ON peer.ptid = {_sql_literal(peer.ptid)}
  WHERE actor.ptid = {_sql_literal(actor.ptid)}
),
next_follow_id AS (
  SELECT coalesce(max(id), 0) AS max_id
  FROM follows
),
relationship_edges AS (
  SELECT actor_id AS follower_id, peer_id AS following_id, 1 AS id_offset
  FROM actor_pair
  UNION ALL
  SELECT peer_id AS follower_id, actor_id AS following_id, 2 AS id_offset
  FROM actor_pair
)
INSERT INTO follows (
  id,
  follower_id,
  following_id,
  created_at
)
SELECT
  next_follow_id.max_id + relationship_edges.id_offset,
  relationship_edges.follower_id,
  relationship_edges.following_id,
  clock_timestamp()
FROM relationship_edges
CROSS JOIN next_follow_id
ON CONFLICT (follower_id, following_id) DO NOTHING;
INSERT INTO social_friend_requests (
  request_id,
  federation_id,
  authority_station_peer_id,
  sender_ptid,
  receiver_ptid,
  sender_actor_ref_bytes,
  receiver_actor_ref_bytes,
  sender_home_station_peer_id,
  receiver_home_station_peer_id,
  message,
  state,
  sequence,
  last_event_hash,
  last_event_bytes,
  authority_confirmed,
  created_at,
  responded_at
) VALUES (
  {_sql_literal(friendship.request_id)},
  {_sql_literal(friendship.federation_id)},
  {_sql_literal(friendship.receiver.home_station_peer_id)},
  {_sql_literal(friendship.sender.ptid)},
  {_sql_literal(friendship.receiver.ptid)},
  {_sql_bytes(sender_ref)},
  {_sql_bytes(receiver_ref)},
  {_sql_literal(friendship.sender.home_station_peer_id)},
  {_sql_literal(friendship.receiver.home_station_peer_id)},
  '',
  2,
  2,
  {_sql_bytes(friendship.accepted_event_hash)},
  {_sql_bytes(friendship.accepted_event_bytes)},
  TRUE,
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1})
)
ON CONFLICT (request_id) DO UPDATE SET
  federation_id = EXCLUDED.federation_id,
  authority_station_peer_id = EXCLUDED.authority_station_peer_id,
  sender_ptid = EXCLUDED.sender_ptid,
  receiver_ptid = EXCLUDED.receiver_ptid,
  sender_actor_ref_bytes = EXCLUDED.sender_actor_ref_bytes,
  receiver_actor_ref_bytes = EXCLUDED.receiver_actor_ref_bytes,
  sender_home_station_peer_id = EXCLUDED.sender_home_station_peer_id,
  receiver_home_station_peer_id = EXCLUDED.receiver_home_station_peer_id,
  state = EXCLUDED.state,
  sequence = EXCLUDED.sequence,
  last_event_hash = EXCLUDED.last_event_hash,
  last_event_bytes = EXCLUDED.last_event_bytes,
  authority_confirmed = EXCLUDED.authority_confirmed,
  created_at = EXCLUDED.created_at,
  responded_at = EXCLUDED.responded_at;
INSERT INTO social_relationship_projections (
  owner_ptid,
  peer_ptid,
  request_id,
  accepted_event_id,
  accepted_event_hash,
  accepted_at
) VALUES (
  {_sql_literal(actor.ptid)},
  {_sql_literal(peer.ptid)},
  {_sql_literal(friendship.request_id)},
  {_sql_literal(friendship.accepted_event_id)},
  {_sql_bytes(friendship.accepted_event_hash)},
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1})
)
ON CONFLICT (owner_ptid, peer_ptid) DO UPDATE SET
  request_id = EXCLUDED.request_id,
  accepted_event_id = EXCLUDED.accepted_event_id,
  accepted_event_hash = EXCLUDED.accepted_event_hash,
  accepted_at = EXCLUDED.accepted_at;
DO $acceptance$
DECLARE
  peer_actor_count integer;
  relationship_edge_count integer;
  accepted_request_count integer;
  federation_membership_count integer;
BEGIN
{peer_projection_check}
  SELECT count(*) INTO relationship_edge_count
  FROM follows
  WHERE (follower_id, following_id) IN (
    (
      (SELECT id FROM touch_actor WHERE ptid = {_sql_literal(actor.ptid)}),
      (SELECT id FROM touch_actor WHERE ptid = {_sql_literal(peer.ptid)})
    ),
    (
      (SELECT id FROM touch_actor WHERE ptid = {_sql_literal(peer.ptid)}),
      (SELECT id FROM touch_actor WHERE ptid = {_sql_literal(actor.ptid)})
    )
  );
  IF relationship_edge_count <> 2 THEN
    RAISE EXCEPTION 'cross-Station accepted relationship is incomplete';
  END IF;

  SELECT count(*) INTO accepted_request_count
  FROM social_friend_requests
  WHERE request_id = {_sql_literal(friendship.request_id)}
    AND state = 2
    AND sequence = 2
    AND authority_confirmed = TRUE;
  IF accepted_request_count <> 1 THEN
    RAISE EXCEPTION 'canonical accepted Friend Request projection is incomplete';
  END IF;

  SELECT count(*) INTO federation_membership_count
  FROM federation_station_membership
  WHERE federation_id = {_sql_literal(friendship.federation_id)}
    AND station_peer_id IN (
      {membership_station_ids}
    )
    AND status = 'active';
  IF federation_membership_count <> {len(members_by_station)} THEN
    RAISE EXCEPTION 'Chat fixture Federation membership is incomplete';
  END IF;
END
$acceptance$;
"""


def seed_same_station_contact(
    station_url: str,
    environment_name: str,
    actor: FixtureActorRecord,
    peer: FixtureActorRecord,
    federation_members: Iterable[FixtureActorRecord],
) -> None:
    environment = acceptance_station_environment(station_url, environment_name)
    verify_disposable_station_runtime(environment)
    members = tuple(federation_members)
    if not members:
        raise RuntimeError("Chat fixture Federation requires actors")
    if (
        actor.home_station_peer_id != peer.home_station_peer_id
        or actor.home_station_peer_id == ""
    ):
        raise RuntimeError(
            "same-Station canonical contact actors must share one Station"
        )

    federation_owner = min(members, key=lambda member: member.ptid)
    friendship = _accepted_friendship(
        actor,
        peer,
        fixture_federation_id(members),
    )
    sender_ref = _encode_social_proto(
        "peers_touch.model.actor.v1.ActorRef",
        _actor_ref_text(friendship.sender),
    )
    receiver_ref = _encode_social_proto(
        "peers_touch.model.actor.v1.ActorRef",
        _actor_ref_text(friendship.receiver),
    )
    created_at = time.strftime(
        "%Y-%m-%d %H:%M:%S+00:00",
        time.gmtime(FIXTURE_FRIENDSHIP_CREATED_AT_UNIX),
    )
    accepted_at = time.strftime(
        "%Y-%m-%d %H:%M:%S+00:00",
        time.gmtime(FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1),
    )
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") != LOCAL_SOURCE_RUNTIME:
        sql = f"""
BEGIN;
INSERT INTO federation (
  federation_id, name, description, status, policy_type,
  sequencer_station_peer_id, genesis_hash, head_hash, head_seq,
  created_by_actor_ptid, created_by_station_peer_id, created_at, updated_at
) VALUES (
  {_sql_literal(friendship.federation_id)},
  'chat-native-acceptance',
  '',
  'active',
  'single_admin',
  {_sql_literal(federation_owner.home_station_peer_id)},
  {_sql_bytes(bytes(32))},
  {_sql_bytes(bytes(32))},
  0,
  {_sql_literal(federation_owner.ptid)},
  {_sql_literal(federation_owner.home_station_peer_id)},
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX})
)
ON CONFLICT (federation_id) DO UPDATE SET
  status = EXCLUDED.status,
  sequencer_station_peer_id = EXCLUDED.sequencer_station_peer_id,
  created_by_actor_ptid = EXCLUDED.created_by_actor_ptid,
  created_by_station_peer_id = EXCLUDED.created_by_station_peer_id,
  updated_at = EXCLUDED.updated_at;
INSERT INTO federation_station_membership (
  federation_id, station_peer_id, station_name, station_url, role,
  status, joined_at, approved_by_event_id
) VALUES (
  {_sql_literal(friendship.federation_id)},
  {_sql_literal(federation_owner.home_station_peer_id)},
  {_sql_literal(federation_owner.home_station_domain)},
  {_sql_literal(station_url.rstrip("/"))},
  'founder',
  'active',
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
  ''
)
ON CONFLICT (federation_id, station_peer_id) DO UPDATE SET
  station_name = EXCLUDED.station_name,
  station_url = EXCLUDED.station_url,
  role = EXCLUDED.role,
  status = EXCLUDED.status;
INSERT INTO social_friend_requests (
  request_id, federation_id, authority_station_peer_id,
  sender_ptid, receiver_ptid, sender_actor_ref_bytes,
  receiver_actor_ref_bytes, sender_home_station_peer_id,
  receiver_home_station_peer_id, message, state, sequence,
  last_event_hash, last_event_bytes, authority_confirmed,
  created_at, responded_at
) VALUES (
  {_sql_literal(friendship.request_id)},
  {_sql_literal(friendship.federation_id)},
  {_sql_literal(friendship.receiver.home_station_peer_id)},
  {_sql_literal(friendship.sender.ptid)},
  {_sql_literal(friendship.receiver.ptid)},
  {_sql_bytes(sender_ref)},
  {_sql_bytes(receiver_ref)},
  {_sql_literal(friendship.sender.home_station_peer_id)},
  {_sql_literal(friendship.receiver.home_station_peer_id)},
  '',
  2,
  2,
  {_sql_bytes(friendship.accepted_event_hash)},
  {_sql_bytes(friendship.accepted_event_bytes)},
  TRUE,
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX}),
  to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1})
)
ON CONFLICT (request_id) DO UPDATE SET
  federation_id = EXCLUDED.federation_id,
  authority_station_peer_id = EXCLUDED.authority_station_peer_id,
  sender_ptid = EXCLUDED.sender_ptid,
  receiver_ptid = EXCLUDED.receiver_ptid,
  sender_actor_ref_bytes = EXCLUDED.sender_actor_ref_bytes,
  receiver_actor_ref_bytes = EXCLUDED.receiver_actor_ref_bytes,
  sender_home_station_peer_id = EXCLUDED.sender_home_station_peer_id,
  receiver_home_station_peer_id = EXCLUDED.receiver_home_station_peer_id,
  state = EXCLUDED.state,
  sequence = EXCLUDED.sequence,
  last_event_hash = EXCLUDED.last_event_hash,
  last_event_bytes = EXCLUDED.last_event_bytes,
  authority_confirmed = EXCLUDED.authority_confirmed,
  created_at = EXCLUDED.created_at,
  responded_at = EXCLUDED.responded_at;
INSERT INTO social_relationship_projections (
  owner_ptid, peer_ptid, request_id, accepted_event_id,
  accepted_event_hash, accepted_at
) VALUES
  (
    {_sql_literal(actor.ptid)},
    {_sql_literal(peer.ptid)},
    {_sql_literal(friendship.request_id)},
    {_sql_literal(friendship.accepted_event_id)},
    {_sql_bytes(friendship.accepted_event_hash)},
    to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1})
  ),
  (
    {_sql_literal(peer.ptid)},
    {_sql_literal(actor.ptid)},
    {_sql_literal(friendship.request_id)},
    {_sql_literal(friendship.accepted_event_id)},
    {_sql_bytes(friendship.accepted_event_hash)},
    to_timestamp({FIXTURE_FRIENDSHIP_CREATED_AT_UNIX + 1})
  )
ON CONFLICT (owner_ptid, peer_ptid) DO UPDATE SET
  request_id = EXCLUDED.request_id,
  accepted_event_id = EXCLUDED.accepted_event_id,
  accepted_event_hash = EXCLUDED.accepted_event_hash,
  accepted_at = EXCLUDED.accepted_at;
DO $acceptance$
DECLARE
  accepted_request_count integer;
  relationship_count integer;
  membership_count integer;
BEGIN
  SELECT count(*) INTO accepted_request_count
  FROM social_friend_requests
  WHERE request_id = {_sql_literal(friendship.request_id)}
    AND state = 2
    AND sequence = 2
    AND authority_confirmed = TRUE;
  SELECT count(*) INTO relationship_count
  FROM social_relationship_projections
  WHERE request_id = {_sql_literal(friendship.request_id)}
    AND owner_ptid IN (
      {_sql_literal(actor.ptid)},
      {_sql_literal(peer.ptid)}
    );
  SELECT count(*) INTO membership_count
  FROM federation_station_membership
  WHERE federation_id = {_sql_literal(friendship.federation_id)}
    AND station_peer_id =
      {_sql_literal(federation_owner.home_station_peer_id)}
    AND status = 'active';
  IF accepted_request_count <> 1 OR relationship_count <> 2
    OR membership_count <> 1 THEN
    RAISE EXCEPTION 'same-Station canonical accepted relationship is incomplete';
  END IF;
END
$acceptance$;
COMMIT;
"""
        _remote_psql(environment, sql)
        return

    database = environment["PT_ACCEPTANCE_LOCAL_DATABASE"]
    with closing(sqlite3.connect(database, timeout=10)) as connection:
        connection.execute("PRAGMA busy_timeout = 10000")
        connection.execute("BEGIN IMMEDIATE")
        try:
            connection.execute(
                """
INSERT INTO federation (
  federation_id, name, description, status, policy_type,
  sequencer_station_peer_id, genesis_hash, head_hash, head_seq,
  created_by_actor_ptid, created_by_station_peer_id, created_at, updated_at
) VALUES (?, ?, '', 'active', 'single_admin', ?, ?, ?, 0, ?, ?, ?, ?)
ON CONFLICT (federation_id) DO UPDATE SET
  status = excluded.status,
  sequencer_station_peer_id = excluded.sequencer_station_peer_id,
  created_by_actor_ptid = excluded.created_by_actor_ptid,
  created_by_station_peer_id = excluded.created_by_station_peer_id,
  updated_at = excluded.updated_at
""",
                (
                    friendship.federation_id,
                    "chat-native-acceptance",
                    federation_owner.home_station_peer_id,
                    bytes(32),
                    bytes(32),
                    federation_owner.ptid,
                    federation_owner.home_station_peer_id,
                    created_at,
                    created_at,
                ),
            )
            connection.execute(
                """
INSERT INTO federation_station_membership (
  federation_id, station_peer_id, station_name, station_url, role,
  status, joined_at, approved_by_event_id
) VALUES (?, ?, ?, ?, 'founder', 'active', ?, '')
ON CONFLICT (federation_id, station_peer_id) DO UPDATE SET
  station_name = excluded.station_name,
  station_url = excluded.station_url,
  role = excluded.role,
  status = excluded.status
""",
                (
                    friendship.federation_id,
                    federation_owner.home_station_peer_id,
                    federation_owner.home_station_domain,
                    station_url.rstrip("/"),
                    created_at,
                ),
            )
            connection.execute(
                """
INSERT INTO social_friend_requests (
  request_id, federation_id, authority_station_peer_id,
  sender_ptid, receiver_ptid, sender_actor_ref_bytes,
  receiver_actor_ref_bytes, sender_home_station_peer_id,
  receiver_home_station_peer_id, message, state, sequence,
  last_event_hash, last_event_bytes, authority_confirmed,
  created_at, responded_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 2, 2, ?, ?, 1, ?, ?)
ON CONFLICT (request_id) DO UPDATE SET
  federation_id = excluded.federation_id,
  authority_station_peer_id = excluded.authority_station_peer_id,
  sender_ptid = excluded.sender_ptid,
  receiver_ptid = excluded.receiver_ptid,
  sender_actor_ref_bytes = excluded.sender_actor_ref_bytes,
  receiver_actor_ref_bytes = excluded.receiver_actor_ref_bytes,
  sender_home_station_peer_id = excluded.sender_home_station_peer_id,
  receiver_home_station_peer_id = excluded.receiver_home_station_peer_id,
  state = excluded.state,
  sequence = excluded.sequence,
  last_event_hash = excluded.last_event_hash,
  last_event_bytes = excluded.last_event_bytes,
  authority_confirmed = excluded.authority_confirmed,
  created_at = excluded.created_at,
  responded_at = excluded.responded_at
""",
                (
                    friendship.request_id,
                    friendship.federation_id,
                    friendship.receiver.home_station_peer_id,
                    friendship.sender.ptid,
                    friendship.receiver.ptid,
                    sender_ref,
                    receiver_ref,
                    friendship.sender.home_station_peer_id,
                    friendship.receiver.home_station_peer_id,
                    friendship.accepted_event_hash,
                    friendship.accepted_event_bytes,
                    created_at,
                    accepted_at,
                ),
            )
            connection.executemany(
                """
INSERT INTO social_relationship_projections (
  owner_ptid, peer_ptid, request_id, accepted_event_id,
  accepted_event_hash, accepted_at
) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (owner_ptid, peer_ptid) DO UPDATE SET
  request_id = excluded.request_id,
  accepted_event_id = excluded.accepted_event_id,
  accepted_event_hash = excluded.accepted_event_hash,
  accepted_at = excluded.accepted_at
""",
                (
                    (
                        actor.ptid,
                        peer.ptid,
                        friendship.request_id,
                        friendship.accepted_event_id,
                        friendship.accepted_event_hash,
                        accepted_at,
                    ),
                    (
                        peer.ptid,
                        actor.ptid,
                        friendship.request_id,
                        friendship.accepted_event_id,
                        friendship.accepted_event_hash,
                        accepted_at,
                    ),
                ),
            )
            accepted_count = connection.execute(
                """
SELECT count(*)
FROM social_friend_requests
WHERE request_id = ? AND state = 2 AND sequence = 2
  AND authority_confirmed = 1
""",
                (friendship.request_id,),
            ).fetchone()[0]
            relationship_count = connection.execute(
                """
SELECT count(*)
FROM social_relationship_projections
WHERE request_id = ?
  AND owner_ptid IN (?, ?)
""",
                (friendship.request_id, actor.ptid, peer.ptid),
            ).fetchone()[0]
            if accepted_count != 1 or relationship_count != 2:
                raise RuntimeError(
                    "same-Station canonical accepted relationship is incomplete"
                )
            connection.commit()
        except BaseException:
            connection.rollback()
            raise


def _inspect_acceptance_group_sfu(
    environment: dict[str, str],
    sfu_url: str,
) -> dict[str, object]:
    parsed = urllib.parse.urlparse(sfu_url)
    if (
        parsed.scheme not in {"ws", "wss"}
        or parsed.hostname != environment.get("PT_DEPLOY_HOST")
        or parsed.username or parsed.password
        or parsed.path not in {"", "/"}
        or parsed.params or parsed.query or parsed.fragment
    ):
        raise RuntimeError("Disposable group SFU URL does not match its reviewed host")
    port = parsed.port or (443 if parsed.scheme == "wss" else 80)
    project = environment["PT_ACCEPTANCE_COMPOSE_PROJECT"]
    container = f"{project}-livekit-1"
    template = (
        '{"container":{{json .Name}},"imageId":{{json .Image}},'
        '"labels":{{json .Config.Labels}},"state":{{json .State}},'
        '"ports":{{json .NetworkSettings.Ports}}}'
    )
    raw = _remote_command(
        environment,
        "docker inspect --format " + shlex.quote(template) + " " + shlex.quote(container),
    )
    try:
        inspection = json.loads(raw)
    except json.JSONDecodeError as error:
        raise RuntimeError("Disposable group SFU inspection is invalid") from error
    labels = inspection.get("labels") or {}
    state = inspection.get("state") or {}
    ports = (inspection.get("ports") or {}).get("7880/tcp") or []
    if (
        inspection.get("container") != f"/{container}"
        or labels.get("com.docker.compose.project") != project
        or labels.get("com.docker.compose.service") != "livekit"
        or labels.get("org.opencontainers.image.source") != "https://github.com/livekit/livekit"
        or labels.get("org.opencontainers.image.revision") != GROUP_SFU_SOURCE_REVISION
        or labels.get("net.peers-touch.group-admission") != GROUP_SFU_ADMISSION_CONTRACT
        or state.get("Running") is not True
        or not state.get("StartedAt")
        or not re.fullmatch(r"sha256:[0-9a-f]{64}", str(inspection.get("imageId") or ""))
        or not any(
            binding.get("HostPort") == str(port)
            and binding.get("HostIp") in {"0.0.0.0", "::", parsed.hostname}
            for binding in ports if isinstance(binding, dict)
        )
    ):
        raise RuntimeError("Disposable group SFU container/source/port identity mismatch")
    return {
        "host": parsed.hostname, "url": sfu_url, "container": container,
        "composeProject": project, "service": "livekit",
        "imageId": inspection["imageId"], "sourceRevision": GROUP_SFU_SOURCE_REVISION,
        "admissionContract": GROUP_SFU_ADMISSION_CONTRACT,
        "startedAt": state["StartedAt"],
        "health": (state.get("Health") or {}).get("Status"),
    }


def restart_acceptance_group_sfu(
    station_service: Mapping[str, object],
    sfu_url: str,
) -> dict[str, object]:
    """Restart only the shared SFU belonging to a leased disposable Station."""
    if os.environ.get("CHAT_ACCEPTANCE_ALLOW_SFU_RESTART") != "1":
        raise RuntimeError("CHAT_ACCEPTANCE_ALLOW_SFU_RESTART=1 is required")
    if station_service.get("kind") != "station":
        raise RuntimeError("Group SFU restart requires an original Station service")
    station_url = str(station_service.get("endpoint") or "")
    deployment = str(station_service.get("deploymentEnvironment") or "")
    if not station_url or not deployment:
        raise RuntimeError("Group SFU restart Station binding is incomplete")
    environment = acceptance_station_environment(station_url, deployment)
    runtime_identity = verify_disposable_station_runtime(environment)
    # Read only the declared public URL; API keys/secrets never leave this process.
    projection = (
        "import json,sys; values=json.load(sys.stdin); "
        "print(next((v.split('=',1)[1] for v in values "
        "if v.startswith('LIVEKIT_PUBLIC_URL=')), ''))"
    )
    declared_url = _remote_command(
        environment,
        "docker inspect --format '{{json .Config.Env}}' "
        + shlex.quote(environment["PT_ACCEPTANCE_STATION_CONTAINER"])
        + " | python3 -c " + shlex.quote(projection),
    )
    if declared_url.rstrip("/") != sfu_url.rstrip("/"):
        raise RuntimeError("Group SFU grant URL differs from the bound Station declaration")
    before = _inspect_acceptance_group_sfu(environment, sfu_url)
    if before["health"] != "healthy":
        raise RuntimeError("Disposable group SFU is not healthy before restart")
    container = str(before["container"])
    restarted = _remote_command(environment, "docker restart " + shlex.quote(container))
    if restarted != container:
        raise RuntimeError("Group SFU restart returned an unexpected container")
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        after = _inspect_acceptance_group_sfu(environment, sfu_url)
        if after["imageId"] != before["imageId"]:
            raise RuntimeError("Group SFU image changed during restart")
        if after["startedAt"] == before["startedAt"]:
            raise RuntimeError("Group SFU container start timestamp did not change")
        if after["health"] == "healthy":
            return {
                "environment": environment["PT_ACCEPTANCE_ENVIRONMENT"],
                "stationRuntimeIdentity": runtime_identity,
                "before": before, "after": after,
            }
        threading.Event().wait(1)
    raise RuntimeError("Disposable group SFU did not become healthy after restart")


def restart_acceptance_station(
    station_url: str,
    expected_commit: str,
) -> dict[str, object]:
    if os.environ.get("CHAT_ACCEPTANCE_ALLOW_STATION_RESTART") != "1":
        raise RuntimeError(
            "CHAT_ACCEPTANCE_ALLOW_STATION_RESTART=1 is required for the "
            "authorized disposable Station restart scenario"
        )

    environment = acceptance_station_environment(station_url)
    runtime_identity = verify_disposable_station_runtime(environment)
    host = environment.get("PT_DEPLOY_HOST", "").strip()

    before_version = _station_version(station_url)
    before_commit = str(before_version.get("build_commit") or "")
    if not _commits_match(before_commit, expected_commit):
        raise RuntimeError(
            "Chat Acceptance Station commit mismatch before restart: "
            f"station={before_commit or 'missing'} expected={expected_commit}"
        )
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        return _restart_local_source_station(
            environment,
            runtime_identity,
            station_url,
            expected_commit,
            before_commit,
        )

    container = environment["PT_ACCEPTANCE_STATION_CONTAINER"]
    inspect = f"docker inspect -f '{{{{.State.StartedAt}}}}' {container}"
    before_started_at = _remote_command(environment, inspect)
    if not before_started_at:
        raise RuntimeError(
            "Chat Acceptance Station start timestamp is unavailable"
        )

    restarted_container = _remote_command(environment, f"docker restart {container}")
    if restarted_container != container:
        raise RuntimeError(
            "Chat Acceptance Station restart returned an unexpected container: "
            f"{restarted_container or 'missing'}"
        )

    deadline = time.monotonic() + 180
    last_error = ""
    after_version: dict[str, object] | None = None
    while time.monotonic() < deadline:
        try:
            candidate = _station_version(station_url)
            candidate_commit = str(candidate.get("build_commit") or "")
            if _commits_match(candidate_commit, expected_commit):
                after_version = candidate
                break
            last_error = (
                "Chat Acceptance Station returned a different commit after restart: "
                f"{candidate_commit or 'missing'}"
            )
        except Exception as error:
            last_error = str(error)
        threading.Event().wait(1)
    if after_version is None:
        raise RuntimeError(
            "Chat Acceptance Station did not recover after restart"
            + (f": {last_error}" if last_error else "")
        )

    after_started_at = _remote_command(environment, inspect)
    if not after_started_at or after_started_at == before_started_at:
        raise RuntimeError(
            "Chat Acceptance Station container start timestamp did not change"
        )
    after_commit = str(after_version.get("build_commit") or "")
    return {
        "environment": environment["PT_ACCEPTANCE_ENVIRONMENT"],
        "runtimeIdentity": runtime_identity,
        "host": host,
        "container": container,
        "beforeStartedAt": before_started_at,
        "afterStartedAt": after_started_at,
        "beforeCommit": before_commit,
        "afterCommit": after_commit,
    }


def _restart_local_source_station(
    environment: dict[str, str],
    runtime_identity: dict[str, str],
    station_url: str,
    expected_commit: str,
    before_commit: str,
) -> dict[str, object]:
    before_pid = str(runtime_identity.get("pid") or "")
    if not before_pid.isdigit():
        raise RuntimeError(
            "Local source Chat Acceptance Station PID is unavailable"
        )

    _run_local_station_action("station-stop", timeout=60)
    _run_local_station_action("station", timeout=240)

    after_identity = verify_disposable_station_runtime(environment)
    after_pid = str(after_identity.get("pid") or "")
    if not after_pid.isdigit() or after_pid == before_pid:
        raise RuntimeError(
            "Local source Chat Acceptance Station process identity did not change"
        )
    after_version = _station_version(station_url)
    after_commit = str(after_version.get("build_commit") or "")
    if not _commits_match(after_commit, expected_commit):
        raise RuntimeError(
            "Chat Acceptance Station returned a different commit after restart: "
            f"{after_commit or 'missing'}"
        )
    return {
        "environment": environment["PT_ACCEPTANCE_ENVIRONMENT"],
        "runtimeIdentity": after_identity,
        "runtimeKind": LOCAL_SOURCE_RUNTIME,
        "host": urllib.parse.urlparse(station_url).hostname or "",
        "beforePid": before_pid,
        "afterPid": after_pid,
        "beforeCommit": before_commit,
        "afterCommit": after_commit,
    }


def reset_local_client_storage(
    accounts: list[str],
    root: Path | None = None,
) -> int:
    reset = 0
    storage_root = root or (
        REPO_ROOT / ".local" / "acceptance" / "embedded-webdriver"
    )
    for account in accounts:
        if SAFE_ACTOR_ROLE.fullmatch(account) is None:
            raise RuntimeError(f"unsupported native Chat fixture account: {account}")
        storage = storage_root / account / "storage"
        if storage.exists():
            shutil.rmtree(storage)
            reset += 1
        storage.mkdir(parents=True, exist_ok=True)
    return reset


def prepare_local_friend_request_lifecycle(
    environment_name: str,
    sender_ptid: str,
    receiver_ptid: str,
    *,
    reset_authorized: bool | None = None,
) -> None:
    require_reset_lease()
    if (
        not sender_ptid.startswith("ptid:")
        or not receiver_ptid.startswith("ptid:")
        or sender_ptid == receiver_ptid
    ):
        raise RuntimeError(
            "friend-request lifecycle requires two distinct canonical PTIDs"
        )

    deployment = deploy_environment(environment_name)
    station_url = deployment.get(
        "PT_ACCEPTANCE_STATION_URL",
        "",
    ).strip()
    environment = acceptance_station_environment(
        station_url,
        environment_name,
    )
    verify_disposable_station_runtime(environment)
    pair = f"""(
  ({_sql_literal(sender_ptid)}, {_sql_literal(receiver_ptid)}),
  ({_sql_literal(receiver_ptid)}, {_sql_literal(sender_ptid)})
)"""
    mutations = f"""
CREATE TEMP TABLE acceptance_friend_request_ids AS
SELECT request_id FROM social_friend_requests
WHERE (sender_ptid, receiver_ptid) IN {pair};
DELETE FROM social_friend_request_commands
WHERE request_id IN (SELECT request_id FROM acceptance_friend_request_ids);
DELETE FROM social_friend_request_effects
WHERE request_id IN (SELECT request_id FROM acceptance_friend_request_ids)
OR (actor_a_ptid, actor_b_ptid) IN {pair};
DELETE FROM social_relationship_projections
WHERE (owner_ptid, peer_ptid) IN {pair};
DELETE FROM friend_chat_friendships
WHERE (actor_ptid, peer_ptid) IN {pair};
DELETE FROM social_friend_requests
WHERE (sender_ptid, receiver_ptid) IN {pair};
DELETE FROM follows
WHERE (follower_id, following_id) IN (
  SELECT sender.id, receiver.id
  FROM touch_actor AS sender
  JOIN touch_actor AS receiver
    ON receiver.ptid = {_sql_literal(receiver_ptid)}
  WHERE sender.ptid = {_sql_literal(sender_ptid)}
  UNION ALL
  SELECT receiver.id, sender.id
  FROM touch_actor AS sender
  JOIN touch_actor AS receiver
    ON receiver.ptid = {_sql_literal(receiver_ptid)}
  WHERE sender.ptid = {_sql_literal(sender_ptid)}
);
"""
    remaining_query = f"""
SELECT
  (SELECT count(*) FROM social_friend_request_commands
   WHERE request_id IN (SELECT request_id FROM acceptance_friend_request_ids))
  + (SELECT count(*) FROM social_friend_request_effects
     WHERE (actor_a_ptid, actor_b_ptid) IN {pair})
  + (SELECT count(*) FROM social_relationship_projections
     WHERE (owner_ptid, peer_ptid) IN {pair})
  + (SELECT count(*) FROM friend_chat_friendships
     WHERE (actor_ptid, peer_ptid) IN {pair})
  + (SELECT count(*) FROM social_friend_requests
     WHERE (sender_ptid, receiver_ptid) IN {pair})
  + (SELECT count(*) FROM follows
     WHERE (follower_id, following_id) IN (
       SELECT sender.id, receiver.id FROM touch_actor AS sender
       JOIN touch_actor AS receiver ON receiver.ptid = {_sql_literal(receiver_ptid)}
       WHERE sender.ptid = {_sql_literal(sender_ptid)}
       UNION ALL
       SELECT receiver.id, sender.id FROM touch_actor AS sender
       JOIN touch_actor AS receiver ON receiver.ptid = {_sql_literal(receiver_ptid)}
       WHERE sender.ptid = {_sql_literal(sender_ptid)}
     ))
"""
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        with closing(sqlite3.connect(
            environment["PT_ACCEPTANCE_LOCAL_DATABASE"], timeout=10,
        )) as connection:
            connection.executescript("BEGIN IMMEDIATE;\n" + mutations)
            remaining = connection.execute(remaining_query).fetchone()
            if remaining is None or int(remaining[0]) != 0:
                raise RuntimeError(
                    "friend-request lifecycle relationship reset is incomplete"
                )
            connection.execute("DROP TABLE acceptance_friend_request_ids")
            connection.commit()
        return
    sql = f"""
BEGIN;
{mutations}
DO $acceptance$
DECLARE
  remaining_count integer;
BEGIN
  {remaining_query} INTO remaining_count;
  IF remaining_count <> 0 THEN
    RAISE EXCEPTION
      'friend-request lifecycle relationship reset is incomplete';
  END IF;
END
$acceptance$;
DROP TABLE acceptance_friend_request_ids;
COMMIT;
"""
    _remote_psql(environment, sql)


def reset_fixture_follow_edges(
    station_url: str,
    environment_name: str,
    actor_ptids: Iterable[str],
) -> None:
    require_reset_lease()
    ptids = tuple(sorted({
        ptid.strip()
        for ptid in actor_ptids
        if isinstance(ptid, str) and ptid.strip()
    }))
    if not ptids or any(not ptid.startswith("ptid:") for ptid in ptids):
        raise RuntimeError(
            "Social relationship reset requires canonical Actor PTIDs"
        )
    environment = acceptance_station_environment(
        station_url,
        environment_name,
    )
    verify_disposable_station_runtime(environment)
    if environment.get("PT_ACCEPTANCE_RUNTIME_KIND") == LOCAL_SOURCE_RUNTIME:
        database = environment["PT_ACCEPTANCE_LOCAL_DATABASE"]
        placeholders = ",".join("?" for _ in ptids)
        with closing(sqlite3.connect(database, timeout=10)) as connection:
            connection.execute("PRAGMA busy_timeout = 10000")
            connection.execute("BEGIN IMMEDIATE")
            connection.execute(
                f"""
DELETE FROM follows
WHERE follower_id IN (
  SELECT id FROM touch_actor WHERE ptid IN ({placeholders})
)
OR following_id IN (
  SELECT id FROM touch_actor WHERE ptid IN ({placeholders})
)
""",
                (*ptids, *ptids),
            )
            remaining = connection.execute(
                f"""
SELECT count(*)
FROM follows
WHERE follower_id IN (
  SELECT id FROM touch_actor WHERE ptid IN ({placeholders})
)
OR following_id IN (
  SELECT id FROM touch_actor WHERE ptid IN ({placeholders})
)
""",
                (*ptids, *ptids),
            ).fetchone()
            if remaining is None or int(remaining[0]) != 0:
                raise RuntimeError(
                    "Social relationship reset left stale follow edges"
                )
            connection.commit()
        return

    targets = ", ".join(_sql_literal(ptid) for ptid in ptids)
    _remote_psql(
        environment,
        f"""
BEGIN;
DELETE FROM follows
WHERE follower_id IN (
  SELECT id FROM touch_actor WHERE ptid IN ({targets})
)
OR following_id IN (
  SELECT id FROM touch_actor WHERE ptid IN ({targets})
);
DO $acceptance$
DECLARE
  remaining_count integer;
BEGIN
  SELECT count(*)
  INTO remaining_count
  FROM follows
  WHERE follower_id IN (
    SELECT id FROM touch_actor WHERE ptid IN ({targets})
  )
  OR following_id IN (
    SELECT id FROM touch_actor WHERE ptid IN ({targets})
  );
  IF remaining_count <> 0 THEN
    RAISE EXCEPTION
      'Social relationship reset left stale follow edges';
  END IF;
END
$acceptance$;
COMMIT;
""",
    )


def _run_local_station_action(action: str, *, timeout: float) -> None:
    inherited_fds = (
        (int(os.environ["PT_MACHINE_LEASE_FD"]),)
        if os.environ.get("PT_MACHINE_LEASE_KIND") == "station.reset" else ()
    )
    completed = subprocess.run(
        ["make", action], cwd=REPO_ROOT, env=os.environ.copy(),
        pass_fds=inherited_fds, capture_output=True, text=True,
        timeout=timeout, check=False,
    )
    if completed.returncode != 0:
        raise RuntimeError(
            f"Local source Chat Acceptance {action} failed: "
            f"{completed.stderr.strip() or completed.stdout.strip()}"
        )


def reset_station_chat_state(environment_name: str) -> None:
    require_reset_lease()
    profile = active_profile_environment()
    station_url = profile.get("PT_STATION_URL", "").strip()
    local_environment = _local_source_environment(
        station_url,
        environment_name,
    )
    if local_environment is not None:
        verify_disposable_station_runtime(local_environment)
        _run_local_station_action("station-stop", timeout=60)
        database = Path(
            local_environment["PT_ACCEPTANCE_LOCAL_DATABASE"]
        ).resolve()
        for owned_database in (database, Path(f"{database}.groupcall")):
            for path in (
                owned_database,
                Path(f"{owned_database}-wal"),
                Path(f"{owned_database}-shm"),
            ):
                path.unlink(missing_ok=True)
        _run_local_station_action("station", timeout=240)
        verify_disposable_station_runtime(local_environment)
        return
    environment = _runtime_descriptor_environment("", environment_name)
    if environment is None:
        environment = deploy_environment(environment_name)
        station_url = environment.get(
            "PT_ACCEPTANCE_STATION_URL",
            "",
        ).strip()
        environment = acceptance_station_environment(
            station_url,
            environment_name,
        )
    verify_disposable_station_runtime(environment)
    container = environment["PT_ACCEPTANCE_POSTGRES_CONTAINER"]
    canonical_table_names = ", ".join(
        _sql_literal(table) for table in (
            *CHAT_TABLES, *AGENT_RUNTIME_TABLES, *SIGNED_SOCIAL_TABLES,
        )
    )
    retired_table_names = ", ".join(RETIRED_CHAT_TABLES)
    sql = f"""
BEGIN;
DROP TABLE IF EXISTS {retired_table_names} CASCADE;
DO $acceptance_reset$
DECLARE
  existing_tables text;
  projection_table text;
BEGIN
  FOREACH projection_table IN ARRAY ARRAY['social_comments', 'social_reactions']
  LOOP
    IF to_regclass(format('%I.%I', current_schema(), projection_table)) IS NOT NULL THEN
      EXECUTE format(
        'DELETE FROM %I.%I WHERE post_class = %L',
        current_schema(), projection_table, 'public'
      );
    END IF;
  END LOOP;

  SELECT string_agg(
    format('%I.%I', schemaname, tablename),
    ', ' ORDER BY tablename
  )
  INTO existing_tables
  FROM pg_tables
  WHERE schemaname = current_schema()
    AND tablename = ANY (ARRAY[{canonical_table_names}]::text[]);

  IF existing_tables IS NOT NULL THEN
    EXECUTE 'TRUNCATE TABLE ' || existing_tables || ' CASCADE';
  END IF;
END
$acceptance_reset$;
CREATE TEMP TABLE acceptance_program_actor_ids ON COMMIT DROP AS
SELECT id, ptid
FROM touch_actor
WHERE kind IN ('b', 's');

CREATE TEMP TABLE acceptance_program_identity_ids ON COMMIT DROP AS
SELECT id
FROM touch_identities
WHERE type IN ('b', 's');

DELETE FROM follows
WHERE follower_id IN (SELECT id FROM acceptance_program_actor_ids)
   OR following_id IN (SELECT id FROM acceptance_program_actor_ids);
DELETE FROM touch_actor_status
WHERE actor_id IN (SELECT id FROM acceptance_program_actor_ids);
DELETE FROM touch_actor_meta
WHERE actor_id IN (SELECT id FROM acceptance_program_actor_ids);
DELETE FROM touch_actor
WHERE id IN (SELECT id FROM acceptance_program_actor_ids);

DELETE FROM touch_identity_bindings
WHERE identity_id IN (SELECT id FROM acceptance_program_identity_ids);
DELETE FROM touch_identity_aliases
WHERE identity_id IN (SELECT id FROM acceptance_program_identity_ids);
DELETE FROM touch_identity_keys
WHERE identity_id IN (SELECT id FROM acceptance_program_identity_ids);
DELETE FROM touch_identities
WHERE id IN (SELECT id FROM acceptance_program_identity_ids);

DELETE FROM touch_actor WHERE origin = 'remote_cached';
LOCK TABLE follows IN SHARE ROW EXCLUSIVE MODE;
DO $acceptance$
DECLARE
  preset_hash text;
  updated_count integer;
  alice_actor_id bigint;
  bob_actor_id bigint;
  carol_actor_id bigint;
  alice_actor_ptid text;
  bob_actor_ptid text;
  carol_actor_ptid text;
  mutual_follow_count integer;
BEGIN
  SELECT password_hash INTO STRICT preset_hash
  FROM touch_actor
  WHERE email = 'alice@p.t';

  UPDATE touch_actor
  SET password_hash = preset_hash,
      visibility = {INDEXED_ACTOR_VISIBILITY}
  WHERE email IN ('alice@p.t', 'bob@p.t', 'carol@p.t');
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 3 THEN
    RAISE EXCEPTION 'native Chat preset actor set is incomplete';
  END IF;

  SELECT id, ptid INTO STRICT alice_actor_id, alice_actor_ptid
  FROM touch_actor
  WHERE email = 'alice@p.t';
  SELECT id, ptid INTO STRICT bob_actor_id, bob_actor_ptid
  FROM touch_actor
  WHERE email = 'bob@p.t';
  SELECT id, ptid INTO STRICT carol_actor_id, carol_actor_ptid
  FROM touch_actor
  WHERE email = 'carol@p.t';

  IF NOT (
    coalesce(alice_actor_ptid, '') ~ '^ptid:.+$'
    AND coalesce(bob_actor_ptid, '') ~ '^ptid:.+$'
    AND coalesce(carol_actor_ptid, '') ~ '^ptid:.+$'
  ) THEN
    RAISE EXCEPTION 'native Chat preset actor PTIDs are invalid';
  END IF;

  WITH preset_edges(follower_id, following_id) AS (
    VALUES
      (alice_actor_id, bob_actor_id),
      (bob_actor_id, alice_actor_id),
      (alice_actor_id, carol_actor_id),
      (carol_actor_id, alice_actor_id),
      (bob_actor_id, carol_actor_id),
      (carol_actor_id, bob_actor_id)
  ),
  missing_edges AS (
    SELECT
      preset_edges.follower_id,
      preset_edges.following_id,
      row_number() OVER (
        ORDER BY preset_edges.follower_id, preset_edges.following_id
      ) AS id_offset
    FROM preset_edges
    WHERE NOT EXISTS (
      SELECT 1
      FROM follows
      WHERE follows.follower_id = preset_edges.follower_id
        AND follows.following_id = preset_edges.following_id
    )
  ),
  next_follow_id AS (
    SELECT coalesce(max(id), 0) AS max_id
    FROM follows
  )
  INSERT INTO follows (
    id,
    follower_id,
    following_id,
    created_at
  )
  SELECT
    next_follow_id.max_id + missing_edges.id_offset,
    missing_edges.follower_id,
    missing_edges.following_id,
    clock_timestamp()
  FROM missing_edges
  CROSS JOIN next_follow_id
  ORDER BY missing_edges.id_offset;
  SELECT count(*) INTO mutual_follow_count
  FROM follows
  WHERE (follower_id, following_id) IN (
    (alice_actor_id, bob_actor_id),
    (bob_actor_id, alice_actor_id),
    (alice_actor_id, carol_actor_id),
    (carol_actor_id, alice_actor_id),
    (bob_actor_id, carol_actor_id),
    (carol_actor_id, bob_actor_id)
  );
  IF mutual_follow_count <> 6 THEN
    RAISE EXCEPTION 'native Chat preset mutual follows are incomplete';
  END IF;
END
$acceptance$;
COMMIT;
"""
    remote = (
        f"docker exec -i {container} sh -lc "
        "'psql -v ON_ERROR_STOP=1 -U \"$POSTGRES_USER\" -d \"$POSTGRES_DB\"'"
    )
    _remote_transport(environment).run_argv(
        ["sh", "-lc", remote],
        timeout=30,
        check=True,
        input_text=sql,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--environment", required=True)
    parser.add_argument("--accounts", nargs="+", default=["alice", "bob", "charlie"])
    args = parser.parse_args()

    reset_station_chat_state(args.environment)
    reset_roots = reset_local_client_storage(args.accounts)
    print(
        f"native Chat fixture reset: environment={args.environment} "
        f"local_storage_roots={reset_roots}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
