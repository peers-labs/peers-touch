#!/usr/bin/env python3
"""Run the focused V2-J03 governed ToolCall Development Journey."""

from __future__ import annotations

import base64
import hashlib
import http.client
import ipaddress
import json
import os
import secrets
import shlex
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
from collections.abc import Mapping
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[4]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tooling.acceptance.core import ENVIRONMENTS_DIR, EnvironmentContract
from tooling.acceptance.core.evidence_store import (
    EvidenceStore,
    source_identity,
    workspace_id,
)
from tooling.acceptance.core.provisioner import load_env_file, resolve_deployment_environment_path
from tooling.acceptance.gates.agent.capability_binding_development import (
    OPERATION_SCENARIO_ACTOR_ACCOUNT,
    OPERATION_SCENARIO_IDENTITY_FIXTURE,
    authenticate_native_client,
    cleanup_clients,
    confirm_native_actor_identity_enrollment,
    copy_native_runtime_logs,
    identity_fixture_evidence,
    persist_native_actor_identity,
    resolve_operation_scenario_actor,
    resolve_machine_profile,
    seed_native_actor_identity,
)
from tooling.acceptance.gates.agent.foundation_runtime_client import (
    FoundationRuntimePair,
)
from tooling.acceptance.gates.agent.foundation_scenario_runner import (
    _build_client_manifest,
)
from tooling.acceptance.drivers.native import create_native_desktop_adapter
from tooling.acceptance.provisioners.home_station import (
    AGENT_V2_GOVERNED_TOOL_GATE,
    HomeStationProvisioner,
)
from tooling.acceptance.transports import SshTarget, SshTransport, SshTunnel


WORKSPACE_ID = workspace_id(ROOT)
WORK_ITEM_ID = "MCA-V2-ALIGNMENT-J03"
JOURNEY_ID = "V2-J03"
PROFILE = "two"
FIXTURE_TOOL_NAME = "local_clipboard_read"
FIXTURE_CLIPBOARD_TEXT = "mca-j03-clipboard-fixture"
FIXTURE_CLIPBOARD_BYTES = FIXTURE_CLIPBOARD_TEXT.encode("utf-8")
FIXTURE_LOOP_MARKER = "PT_ACCEPTANCE_REPEAT_TOOL_UNTIL_BUDGET"
MAX_REQUEST_BYTES = 1_048_576

REMOTE_TCP_BRIDGE = r"""
import selectors
import socket
import socketserver
import sys

bind_host = sys.argv[1]
listen_port = int(sys.argv[2])
target_port = int(sys.argv[3])

class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        upstream = socket.create_connection(("127.0.0.1", target_port), 5)
        try:
            self.request.setblocking(False)
            upstream.setblocking(False)
            selector = selectors.DefaultSelector()
            selector.register(self.request, selectors.EVENT_READ, upstream)
            selector.register(upstream, selectors.EVENT_READ, self.request)
            try:
                while True:
                    events = selector.select(timeout=30)
                    if not events:
                        continue
                    for key, _ in events:
                        data = key.fileobj.recv(65536)
                        if not data:
                            return
                        key.data.sendall(data)
            finally:
                selector.close()
        finally:
            upstream.close()

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

Server((bind_host, listen_port), Handler).serve_forever()
""".strip()


class GovernedToolDevelopmentError(RuntimeError):
    """The V2-J03 Development Journey failed."""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise GovernedToolDevelopmentError(message)


def require_mapping(value: object, label: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise GovernedToolDevelopmentError(f"{label} must be an object")
    return value


def _provider_evidence_messages(messages: object) -> list[object]:
    """Retain request structure while excluding original media bytes."""
    def block_evidence(block: object) -> object:
        if isinstance(block, Mapping):
            if block.get("type") == "image_url":
                return {"type": "image_url", "image_url": {"url": "[image bytes omitted]"}}
            if block.get("type") == "input_audio":
                audio = block.get("input_audio")
                return {"type": "input_audio", "input_audio": {
                    "data": "[audio bytes omitted]",
                    "format": audio.get("format") if isinstance(audio, Mapping) else None,
                }}
        return block

    return [
        {**message, "content": [block_evidence(block) for block in message["content"]]}
        if isinstance(message, Mapping) and isinstance(message.get("content"), list)
        else message for message in (messages if isinstance(messages, list) else [])
    ]


class _ProviderFixtureServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(
        self,
        *,
        tool_name: str,
        tool_arguments: Mapping[str, Any],
        expected_tool_result: str,
        api_key: str,
        terminal_content: str,
        tool_name_prefix: str = "",
        terminal_only: bool = False,
        expected_system_documents: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(("127.0.0.1", 0), _ProviderFixtureHandler)
        self.tool_name = tool_name
        self.tool_arguments = dict(tool_arguments)
        self.expected_tool_result = expected_tool_result
        self.api_key = api_key
        self.terminal_content = terminal_content
        self.tool_name_prefix = tool_name_prefix
        self.terminal_only = terminal_only
        self.terminal_chunk_chars = 0
        self.terminal_chunk_delay_seconds = 0.0
        self.follow_up_suggestions: list[str] = []
        self.response_gate: threading.Event | None = None
        self.response_gate_timeout_seconds = 30
        self.response_sent = threading.Event()
        self.response_gate_phase = "all"
        self.continuation_tool_arguments: dict[str, Any] | Callable[[Mapping[str, Any]], dict[str, Any]] | None = None
        self.repeat_tool_once_after_result = False
        # When enabled, a new latest-user turn in a conversation that already
        # contains older tool results still receives the configured tool call.
        self.tool_call_for_latest_user = False
        self.terminal_user_prompts: set[str] = set()
        self.failure_status: int | None = None
        self.rate_limit_retry_after_seconds: int | None = None
        self.last_rate_limit_sent_monotonic: float | None = None
        self.reject_invalid_credentials_with_401 = False
        self.context_probe: Callable[[Mapping[str, Any]], tuple[str, dict[str, Any]]] | None = None
        self.disconnect_requests = False
        # Explicit Suite mode: forward the original request to the configured
        # vendor. Credentials and image bodies stay only in memory.
        self.live_upstream_url: str | None = None
        self.expected_system_documents = dict(expected_system_documents or {})
        self.selected_tool_name = ""
        self.request_lock = threading.Lock()
        self.requests: list[dict[str, Any]] = []

    def record_request(self, request: dict[str, Any]) -> int:
        with self.request_lock:
            self.requests.append(request)
            return len(self.requests)

    def snapshot(self) -> list[dict[str, Any]]:
        with self.request_lock:
            return [dict(request) for request in self.requests]

    def record_response(self, request_number: int, tool_name: str) -> None:
        with self.request_lock:
            self.requests[request_number - 1]["responseToolName"] = tool_name

    def resolve_tool_name(
        self,
        tool_names: list[str],
        user_prompt: str = "",
    ) -> str:
        with self.request_lock:
            if self.selected_tool_name:
                return self.selected_tool_name
            if self.tool_name:
                self.selected_tool_name = self.tool_name
            else:
                requested = [
                    name
                    for name in tool_names
                    if (
                        not self.tool_name_prefix
                        or name.startswith(self.tool_name_prefix)
                    )
                    if f"Call {name} " in user_prompt
                ]
                matches = requested or sorted(
                    name
                    for name in tool_names
                    if name.startswith(self.tool_name_prefix)
                )
                if matches:
                    self.selected_tool_name = matches[0]
            return self.selected_tool_name


class _ProviderFixtureHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    @property
    def fixture(self) -> _ProviderFixtureServer:
        return self.server  # type: ignore[return-value]

    def log_message(self, _format: str, *_args: object) -> None:
        return

    def do_POST(self) -> None:
        if self.path != "/v1/chat/completions":
            self.send_error(404)
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error(400)
            return
        if content_length <= 0 or content_length > MAX_REQUEST_BYTES:
            self.send_error(413)
            return
        try:
            request_body = self.rfile.read(content_length)
            payload = json.loads(request_body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_error(400)
            return
        if not isinstance(payload, Mapping):
            self.send_error(400)
            return

        if self.fixture.context_probe is not None and self.fixture.live_upstream_url is None:
            self.send_context_probe_reply(payload)
            return

        messages = payload.get("messages")
        tools = payload.get("tools")
        message_roles = [
            str(message.get("role") or "")
            for message in messages
            if isinstance(messages, list) and isinstance(message, Mapping)
        ] if isinstance(messages, list) else []
        tool_result_messages = [
            message
            for message in messages
            if isinstance(messages, list)
            and isinstance(message, Mapping)
            and message.get("role") == "tool"
        ] if isinstance(messages, list) else []
        repeat_until_stopped = any(
            isinstance(message, Mapping)
            and message.get("role") == "user"
            and FIXTURE_LOOP_MARKER in str(message.get("content") or "")
            for message in messages
        ) if isinstance(messages, list) else False
        tool_names = []
        if isinstance(tools, list):
            for tool in tools:
                if not isinstance(tool, Mapping):
                    continue
                function = tool.get("function")
                if isinstance(function, Mapping):
                    name = str(function.get("name") or "")
                    if name:
                        tool_names.append(name)
        user_prompt = next(
            (
                str(message.get("content") or "")
                for message in reversed(messages)
                if isinstance(message, Mapping)
                and message.get("role") == "user"
            ),
            "",
        ) if isinstance(messages, list) else ""
        live_upstream = self.fixture.live_upstream_url
        selected_tool_name = "" if live_upstream else self.fixture.resolve_tool_name(tool_names, user_prompt)
        follow_up = any(
            isinstance(message, Mapping) and message.get("role") == "system"
            and str(message.get("content") or "").startswith(
                "Generate exactly three brief follow-up questions"
            )
            for message in (messages if isinstance(messages, list) else [])
        )
        has_tool_result = bool(tool_result_messages)
        has_expected_tool_result = any(
            self.fixture.expected_tool_result in str(message.get("content") or "")
            for message in tool_result_messages
        )
        latest_message_role = (
            str(messages[-1].get("role") or "")
            if isinstance(messages, list) and messages and isinstance(messages[-1], Mapping)
            else ""
        )
        bounded_repeat = (
            self.fixture.repeat_tool_once_after_result
            and len(tool_result_messages) == 1
            and has_expected_tool_result
            and not follow_up
            and user_prompt not in self.fixture.terminal_user_prompts
        )
        image_inputs = []
        audio_inputs = []
        for message_index, message in enumerate(messages if isinstance(messages, list) else []):
            if not isinstance(message, Mapping) or not isinstance(message.get("content"), list):
                continue
            for block in message["content"]:
                if isinstance(block, Mapping) and block.get("type") == "input_audio":
                    audio = block.get("input_audio")
                    if not isinstance(audio, Mapping) or audio.get("format") != "wav":
                        continue
                    wav_bytes = base64.b64decode(audio.get("data", ""), validate=True)
                    audio_inputs.append({
                        "messageIndex": message_index,
                        "role": message.get("role"),
                        "byteSize": len(wav_bytes),
                        "sha256": hashlib.sha256(wav_bytes).hexdigest(),
                        "precedingToolCallIds": [
                            row.get("tool_call_id") for row in messages[:message_index]
                            if isinstance(row, Mapping) and row.get("role") == "tool"
                        ],
                    })
                    continue
                if not isinstance(block, Mapping) or block.get("type") != "image_url":
                    continue
                image_url = block.get("image_url")
                uri = image_url.get("url", "") if isinstance(image_url, Mapping) else ""
                if not isinstance(uri, str) or not uri.startswith("data:image/png;base64,"):
                    continue
                png_bytes = base64.b64decode(uri.split(",", 1)[1], validate=True)
                image_inputs.append({
                    "messageIndex": message_index,
                    "role": message.get("role"),
                    "byteSize": len(png_bytes),
                    "sha256": hashlib.sha256(png_bytes).hexdigest(),
                    "precedingToolCallIds": [
                        row.get("tool_call_id") for row in messages[:message_index]
                        if isinstance(row, Mapping) and row.get("role") == "tool"
                    ],
                })
        request_number = self.fixture.record_request(
            {
                "path": self.path,
                **({"receivedMonotonic": time.monotonic()}
                   if self.fixture.rate_limit_retry_after_seconds is not None else {}),
                "stream": payload.get("stream") is True,
                "model": str(payload.get("model") or ""),
                "messageRoles": message_roles,
                "toolNames": tool_names,
                "selectedToolName": selected_tool_name,
                "hasToolResult": has_tool_result,
                **({"imageInputs": image_inputs} if image_inputs else {}),
                **({"audioInputs": audio_inputs} if audio_inputs else {}),
                "lastUserContentSha256": hashlib.sha256(user_prompt.encode("utf-8")).hexdigest(),
                "hasExpectedToolResult": has_expected_tool_result,
                "repeatUntilStopped": repeat_until_stopped,
                "followUpRequest": follow_up,
                "authorizationPresent": (
                    bool(self.headers.get("Authorization")) if live_upstream else
                    self.headers.get("Authorization") == f"Bearer {self.fixture.api_key}"
                ),
                **({
                    "liveUpstream": True,
                    "requestBodySha256": hashlib.sha256(request_body).hexdigest(),
                    "nonImageInputs": _provider_evidence_messages(messages),
                } if live_upstream else {}),
                **({"inputMessages": _provider_evidence_messages(messages)}
                   if (callable(self.fixture.continuation_tool_arguments)
                       or callable(self.fixture.terminal_content)) else {}),
                "systemDocuments": {
                    name: bool(content) and any(
                        isinstance(message, Mapping)
                        and message.get("role") in {"system", "developer"}
                        and content in str(message.get("content") or "")
                        for message in (messages if isinstance(messages, list) else [])
                    )
                    for name, content in self.fixture.expected_system_documents.items()
                },
            }
        )
        if (not live_upstream and self.fixture.reject_invalid_credentials_with_401
            and self.headers.get("Authorization") != f"Bearer {self.fixture.api_key}"):
            self.send_error(401, "Credential revoked")
            return
        if not live_upstream and (
            payload.get("stream") is not True
            or (
                not self.fixture.terminal_only
                and not follow_up
                and not has_tool_result
                and (not selected_tool_name or selected_tool_name not in tool_names)
            )
            or self.headers.get("Authorization")
            != f"Bearer {self.fixture.api_key}"
        ):
            self.send_error(422)
            return
        response_gate = self.fixture.response_gate
        if self.fixture.response_gate_phase == "continuation" and not has_tool_result:
            response_gate = None
        if response_gate is not None and not follow_up:
            if not response_gate.wait(timeout=self.fixture.response_gate_timeout_seconds):
                self.send_error(504)
                return
        if live_upstream:
            self.forward_live_request(live_upstream, request_body, request_number)
            return
        if self.fixture.disconnect_requests and not follow_up:
            self.connection.shutdown(socket.SHUT_RDWR)
            self.connection.close()
            self.close_connection = True
            return
        if self.fixture.failure_status is not None and not follow_up:
            delay = self.fixture.rate_limit_retry_after_seconds
            if self.fixture.failure_status == 429 and delay is not None:
                encoded = b'{"error":{"code":"rate_limit_exceeded","message":"rate limit exceeded"}}'
                self.send_response(429)
                self.send_header("Retry-After", str(delay))
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(encoded)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(encoded)
                self.wfile.flush()
                self.fixture.last_rate_limit_sent_monotonic = time.monotonic()
                self.close_connection = True
                return
            self.send_error(self.fixture.failure_status)
            return

        model = str(payload.get("model") or "mca-j03-model")
        response_tool_name = ""
        force_tool_for_latest_user = (
            self.fixture.tool_call_for_latest_user
            and latest_message_role == "user"
            and user_prompt not in self.fixture.terminal_user_prompts
        )
        if follow_up or self.fixture.terminal_only or user_prompt in self.fixture.terminal_user_prompts or (
            has_tool_result
            and not (repeat_until_stopped or bounded_repeat)
            and not force_tool_for_latest_user
        ):
            terminal_content = self.fixture.terminal_content
            if not follow_up and callable(terminal_content):
                try:
                    terminal_content = terminal_content(payload)
                except (ValueError, TypeError, KeyError):
                    self.send_error(422, "The original terminal tool input is incomplete")
                    return
            content = json.dumps(self.fixture.follow_up_suggestions) if follow_up else terminal_content
            width = self.fixture.terminal_chunk_chars if not follow_up else 0
            parts = [content] if width <= 0 else [
                content[index:index + width] for index in range(0, len(content), width)
            ]
            chunks = [{
                    "model": model,
                    "choices": [{
                        "index": 0,
                        "delta": {"content": part},
                        "finish_reason": None,
                    }],
                } for part in parts] + [{
                    "model": model,
                    "choices": [{
                        "index": 0,
                        "delta": {},
                        "finish_reason": "stop",
                    }],
                }]
        else:
            response_tool_name = selected_tool_name
            arguments = self.fixture.tool_arguments
            if has_tool_result and self.fixture.continuation_tool_arguments is not None:
                arguments = self.fixture.continuation_tool_arguments
                if callable(arguments):
                    try:
                        arguments = arguments(payload)
                    except (ValueError, TypeError, KeyError):
                        self.send_error(422, "The original continuation input is incomplete")
                        return
            chunks = [{
                "model": model,
                "choices": [{
                    "index": 0,
                    "delta": {
                        "tool_calls": [{
                            "index": 0,
                            "id": f"provider-call-{request_number}",
                            "type": "function",
                            "function": {
                                "name": selected_tool_name,
                                "arguments": json.dumps(
                                    arguments,
                                    separators=(",", ":"),
                                    sort_keys=True,
                                ),
                            },
                        }],
                    },
                    "finish_reason": "tool_calls",
                }],
            }]
        body = "".join(
            f"data: {json.dumps(chunk, separators=(',', ':'))}\n\n"
            for chunk in chunks
        ) + "data: [DONE]\n\n"
        encoded = body.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        if self.fixture.terminal_chunk_chars > 0 and not follow_up and not response_tool_name:
            started = time.monotonic_ns()
            for chunk in chunks:
                self.wfile.write(f"data: {json.dumps(chunk, separators=(',', ':'))}\n\n".encode())
                self.wfile.flush()
                if self.fixture.terminal_chunk_delay_seconds:
                    time.sleep(self.fixture.terminal_chunk_delay_seconds)
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
            with self.fixture.request_lock:
                self.fixture.requests[request_number - 1].update(
                    terminalDeltaCount=len(chunks) - 1,
                    terminalStreamDurationMs=(time.monotonic_ns() - started) / 1_000_000,
                )
        else:
            self.wfile.write(encoded)
            self.wfile.flush()
        if self.fixture.repeat_tool_once_after_result:
            self.fixture.record_response(request_number, response_tool_name)
        if response_gate is not None and not follow_up:
            self.fixture.response_sent.set()
        self.close_connection = True

    def forward_live_request(self, endpoint: str, request_body: bytes, request_number: int) -> None:
        target = urlsplit(endpoint)
        if target.scheme not in {"https", "http"} or not target.hostname or (
            target.username or target.password or target.query or target.fragment
        ):
            self.send_error(422, "The Suite upstream endpoint is invalid")
            return
        if target.scheme == "http" and target.hostname not in {"127.0.0.1", "::1", "localhost"}:
            self.send_error(422, "Plain HTTP upstream must be local")
            return
        connection_type = http.client.HTTPSConnection if target.scheme == "https" else http.client.HTTPConnection
        connection = connection_type(target.hostname, target.port, timeout=120)
        digest = hashlib.sha256()
        try:
            # HTTPConnection never follows redirects or copies credentials to
            # another host. The vendor request body is forwarded byte for byte.
            connection.request("POST", target.path.rstrip("/") + "/chat/completions", request_body, {
                "Content-Type": "application/json",
                "Authorization": self.headers.get("Authorization", ""),
                "Accept": "text/event-stream",
            })
            response = connection.getresponse()
            with self.fixture.request_lock:
                self.fixture.requests[request_number - 1]["upstreamStatus"] = response.status
            self.send_response(response.status)
            self.send_header("Content-Type", response.getheader("Content-Type", "application/json"))
            self.send_header("Connection", "close")
            self.end_headers()
            while chunk := response.read1(65536):
                digest.update(chunk)
                self.wfile.write(chunk)
                self.wfile.flush()
            with self.fixture.request_lock:
                self.fixture.requests[request_number - 1]["upstreamResponseSha256"] = digest.hexdigest()
        finally:
            connection.close()
            self.close_connection = True

    def send_context_probe_reply(self, payload: Mapping[str, Any]) -> None:
        if self.headers.get("Authorization") != f"Bearer {self.fixture.api_key}":
            self.send_error(401)
            return
        probe = self.fixture.context_probe
        assert probe is not None
        reply, evidence = probe(payload)
        self.fixture.record_request(evidence)
        model = str(payload.get("model") or "")
        if payload.get("stream") is True:
            encoded = "".join(
                f"data: {json.dumps(chunk)}\n\n"
                for chunk in (
                    {"model": model, "choices": [{"index": 0, "delta": {"content": reply}}]},
                    {"model": model, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
                )
            ).encode() + b"data: [DONE]\n\n"
            media_type = "text/event-stream"
        else:
            encoded = json.dumps({
                "model": model, "choices": [{"index": 0, "message": {"role": "assistant", "content": reply},
                                              "finish_reason": "stop"}],
            }).encode()
            media_type = "application/json"
        self.send_response(200)
        self.send_header("Content-Type", media_type)
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(encoded)
        self.wfile.flush()
        self.close_connection = True


class OpenAIProviderFixture:
    def __init__(
        self,
        *,
        tool_name: str = FIXTURE_TOOL_NAME,
        tool_arguments: Mapping[str, Any] | None = None,
        expected_tool_result: str = FIXTURE_CLIPBOARD_TEXT,
        api_key: str | None = None,
        terminal_content: str = "Governed tool execution completed.",
        thread_name: str = "mca-j03-provider-fixture",
        tool_name_prefix: str = "",
        terminal_only: bool = False,
        expected_system_documents: Mapping[str, str] | None = None,
    ) -> None:
        self.api_key = api_key or secrets.token_urlsafe(32)
        self.server = _ProviderFixtureServer(
            tool_name=tool_name,
            tool_arguments=tool_arguments or {},
            expected_tool_result=expected_tool_result,
            api_key=self.api_key,
            terminal_content=terminal_content,
            tool_name_prefix=tool_name_prefix,
            terminal_only=terminal_only,
            expected_system_documents=expected_system_documents,
        )
        self.started = False
        self.thread = threading.Thread(
            target=self.server.serve_forever,
            name=thread_name,
            daemon=True,
        )

    @property
    def port(self) -> int:
        return int(self.server.server_address[1])

    def start(self) -> None:
        self.thread.start()
        self.started = True

    def stop(self) -> None:
        if self.started:
            self.server.shutdown()
        self.server.server_close()
        if self.started:
            self.thread.join(timeout=5)
            if self.thread.is_alive():
                raise GovernedToolDevelopmentError(
                    "provider fixture thread did not stop"
                )
            self.started = False

    def snapshot(self) -> list[dict[str, Any]]:
        return self.server.snapshot()

    def reset_tool_selection(self) -> None:
        with self.server.request_lock:
            self.server.selected_tool_name = ""


class RemoteProviderBridge:
    def __init__(
        self,
        deployment_environment: str,
        *,
        artifact_prefix: str = "mca-j03-provider",
    ) -> None:
        environment_path = resolve_deployment_environment_path(
            deployment_environment,
        )
        self.environment = load_env_file(environment_path)
        self.host = self.environment.get("PT_DEPLOY_HOST", "").strip()
        user = self.environment.get("PT_DEPLOY_USER", "").strip()
        require(bool(self.host and user), "deployment SSH identity is incomplete")
        self.compose_project = self._compose_project_name(
            self.environment.get("PT_DEPLOY_RESTART_CMD", "")
        )
        self.compose_service = (
            self.environment.get("PT_DEPLOY_ROLE", "").strip()
        )
        require(
            bool(self.compose_project and self.compose_service),
            "deployment Docker identity is incomplete",
        )
        self.transport = SshTransport(
            SshTarget(
                host=self.host,
                user=user,
                port=int(self.environment.get("PT_DEPLOY_SSH_PORT", "22")),
                known_hosts_file=self.environment.get(
                    "PT_DEPLOY_KNOWN_HOSTS_FILE",
                    "",
                ),
            )
        )
        self.tunnel: SshTunnel | None = None
        self.reverse_port = 0
        self.bridge_port = 0
        self.remote_pid = 0
        self.remote_pid_path = ""
        self.remote_log_path = ""
        self.station_gateway = ""
        self.artifact_prefix = artifact_prefix

    @staticmethod
    def _compose_project_name(restart_command: str) -> str:
        tokens = shlex.split(restart_command)
        for index, token in enumerate(tokens):
            if token in {"-p", "--project-name"} and index + 1 < len(tokens):
                return tokens[index + 1]
            if token.startswith("--project-name="):
                return token.split("=", 1)[1]
        return ""

    def _resolve_station_gateway(self) -> str:
        containers = self.transport.run_argv(
            (
                "docker",
                "ps",
                "-q",
                "--filter",
                f"label=com.docker.compose.project={self.compose_project}",
                "--filter",
                f"label=com.docker.compose.service={self.compose_service}",
            ),
            timeout=30,
            check=True,
        )
        container_ids = containers.stdout.split()
        require(
            len(container_ids) == 1,
            "Station provider bridge requires exactly one running container",
        )
        inspected = self.transport.run_argv(
            (
                "docker",
                "inspect",
                "-f",
                "{{range .NetworkSettings.Networks}}{{println .Gateway}}{{end}}",
                container_ids[0],
            ),
            timeout=30,
            check=True,
        )
        for value in inspected.stdout.split():
            try:
                ipaddress.ip_address(value)
            except ValueError:
                continue
            return value
        raise GovernedToolDevelopmentError(
            "Station container gateway is unavailable"
        )

    def _remote_endpoint_ready(self) -> bool:
        probe = self.transport.run_argv(
            (
                "python3",
                "-c",
                (
                    "import socket,sys;"
                    "connection=socket.create_connection("
                    "(sys.argv[1],int(sys.argv[2])),0.5);"
                    "connection.close()"
                ),
                self.station_gateway,
                str(self.bridge_port),
            ),
            timeout=5,
            check=False,
        )
        return probe.returncode == 0

    def start(self, local_port: int, run_id: str) -> str:
        self.station_gateway = self._resolve_station_gateway()
        self.reverse_port = self.transport.available_remote_port()
        self.bridge_port = self.transport.available_remote_port()
        require(
            self.reverse_port != self.bridge_port,
            "remote provider bridge ports collided",
        )
        self.tunnel = self.transport.start_reverse_forward(
            local_port=local_port,
            remote_port=self.reverse_port,
            timeout=15,
        )
        token = "".join(character for character in run_id if character.isalnum())
        self.remote_pid_path = f"/tmp/{self.artifact_prefix}-{token}.pid"
        self.remote_log_path = f"/tmp/{self.artifact_prefix}-{token}.log"
        encoded_script = base64.b64encode(
            REMOTE_TCP_BRIDGE.encode("utf-8")
        ).decode("ascii")
        bootstrap = (
            "import base64;"
            f"exec(base64.b64decode('{encoded_script}'))"
        )
        remote_command = (
            "umask 077; "
            f"nohup python3 -c {shlex.quote(bootstrap)} "
            f"{shlex.quote(self.station_gateway)} "
            f"{self.bridge_port} {self.reverse_port} "
            f">{shlex.quote(self.remote_log_path)} 2>&1 </dev/null & "
            f"echo $! > {shlex.quote(self.remote_pid_path)}; "
            f"cat {shlex.quote(self.remote_pid_path)}"
        )
        started = self.transport.run_argv(
            ("bash", "-lc", remote_command),
            timeout=15,
            check=True,
        )
        pid = started.stdout.strip()
        require(pid.isdecimal(), "remote provider bridge did not return a pid")
        self.remote_pid = int(pid)
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if self._remote_endpoint_ready():
                return f"http://{self.station_gateway}:{self.bridge_port}"
            time.sleep(0.1)
        raise GovernedToolDevelopmentError(
            "remote provider bridge did not become reachable"
        )

    def stop(self) -> dict[str, Any]:
        failures: list[str] = []
        if self.remote_pid:
            stopped = self.transport.run_argv(
                (
                    "bash",
                    "-lc",
                    (
                        f"kill {self.remote_pid} 2>/dev/null || true; "
                        f"rm -f {shlex.quote(self.remote_pid_path)} "
                        f"{shlex.quote(self.remote_log_path)}"
                    ),
                ),
                timeout=10,
                check=False,
            )
            if stopped.returncode != 0:
                failures.append("remote bridge process cleanup failed")
            deadline = time.monotonic() + 5
            while (
                time.monotonic() < deadline
                and self._remote_endpoint_ready()
            ):
                time.sleep(0.05)
            if self._remote_endpoint_ready():
                failures.append("remote bridge port remained open")
        if self.tunnel is not None:
            self.tunnel.stop()
            self.tunnel = None
        if (
            self.reverse_port
            and self.transport.remote_loopback_port_listening(
                self.reverse_port,
                timeout=2,
            )
        ):
            failures.append("SSH reverse-forward port remained open")
        return {
            "status": "clean" if not failures else "failed",
            "failures": failures,
            "reversePort": self.reverse_port,
            "bridgePort": self.bridge_port,
            "stationGateway": self.station_gateway,
            "remotePid": self.remote_pid,
        }


def evaluate_governed_tool(
    journey: Mapping[str, Any],
    provider_requests: list[dict[str, Any]],
) -> dict[str, bool]:
    auxiliary_requests = [row for row in provider_requests if row.get("followUpRequest")]
    provider_requests = [row for row in provider_requests if not row.get("followUpRequest")]
    harness_assertions = require_mapping(
        journey.get("assertions"),
        "Harness assertions",
    )
    cleanup = require_mapping(journey.get("cleanup"), "Harness cleanup")
    receiver = require_mapping(
        journey.get("receiver-dom"),
        "native receiver evidence",
    )
    station = require_mapping(
        journey.get("station-readback"),
        "Station readback evidence",
    )
    first = provider_requests[0] if len(provider_requests) > 0 else {}
    continuation = provider_requests[1] if len(provider_requests) > 1 else {}
    assertions = {
        "auxiliaryProviderAuthority": all(
            row.get("authorizationPresent") is True and row.get("stream") is True
            and not row.get("toolNames") for row in auxiliary_requests
        ),
        "harnessAssertionsPass": (
            bool(harness_assertions)
            and all(value is True for value in harness_assertions.values())
        ),
        "harnessCleanupComplete": cleanup.get("status") == "clean",
        "deterministicProviderSequence": (
            len(provider_requests) == 2
            and first.get("path") == "/v1/chat/completions"
            and first.get("stream") is True
            and first.get("authorizationPresent") is True
            and first.get("hasToolResult") is False
            and FIXTURE_TOOL_NAME in first.get("toolNames", [])
            and continuation.get("path") == "/v1/chat/completions"
            and continuation.get("stream") is True
            and continuation.get("authorizationPresent") is True
            and continuation.get("hasToolResult") is True
            and continuation.get("hasExpectedToolResult") is True
        ),
        "nativeReceiverObserved": (
            receiver.get("visible") is True
            and receiver.get("status") == "success"
            and receiver.get("governanceVisible") is True
        ),
        "stationLineageObserved": (
            station.get("entityKind") == "agent-tool-call-lineage"
            and station.get("sourceHash") == station.get("replayHash")
        ),
    }
    failed = sorted(name for name, passed in assertions.items() if not passed)
    if failed:
        raise GovernedToolDevelopmentError(
            "V2-J03 facts failed assertions: " + ", ".join(failed)
        )
    return assertions


def main() -> int:
    started_at = time.monotonic()
    artifact_run_id = datetime.now(timezone.utc).strftime(
        "%Y%m%dT%H%M%S%fZ"
    )
    artifact_dir = (
        Path.home()
        / ".peers-touch"
        / "dev"
        / "workspaces"
        / WORKSPACE_ID
        / "workflow"
        / WORK_ITEM_ID
        / "artifacts"
        / artifact_run_id
    )
    artifact_dir.mkdir(parents=True, exist_ok=False)
    attestation_root = Path("/tmp") / f"mca-governed-tool-{artifact_run_id}"
    os.environ["PT_ACCEPTANCE_ARTIFACT_ROOT"] = str(attestation_root)
    store = EvidenceStore(attestation_root, worktree=ROOT)
    attestation_run = store.begin_run(
        AGENT_V2_GOVERNED_TOOL_GATE,
        source=source_identity(ROOT),
    )
    os.environ["PT_ACCEPTANCE_WORKSPACE_ID"] = store.workspace_id
    os.environ["PT_ACCEPTANCE_GATE_ID"] = AGENT_V2_GOVERNED_TOOL_GATE
    os.environ["PT_ACCEPTANCE_RUN_ID"] = attestation_run.run_id
    os.environ["PT_ACCEPTANCE_APPROVED_PROFILE"] = PROFILE

    activation = subprocess.run(
        ["make", "profile", f"PROFILE={PROFILE}"],
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
        timeout=30,
    )
    require(activation.returncode == 0, "failed to activate Profile two")
    profile_name, profile_file, slot, profile_env = resolve_machine_profile()
    require(profile_name == PROFILE, "active profile is not Profile two")
    deployment_environment = profile_env.get("PT_STATION_DEPLOY_ENV", "")
    require(
        bool(deployment_environment),
        "Profile two has no Station deployment environment",
    )
    os.environ.update(profile_env)
    os.environ["PT_DEV_PROFILE"] = PROFILE

    provisioner = HomeStationProvisioner(
        EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "home-station.yaml")
    )
    provisioner._resolve_active_profile = lambda: (
        profile_name,
        profile_file,
        slot,
        dict(profile_env),
    )
    provider_fixture = OpenAIProviderFixture()
    provider_bridge = RemoteProviderBridge(deployment_environment)
    runtime_pair: FoundationRuntimePair | None = None
    native_adapter = None
    original_clipboard: bytes | None = None
    manifest = None
    capture: dict[str, Any] = {}
    assertions: dict[str, bool] = {}
    primary_error: BaseException | None = None
    cleanup: dict[str, Any] = {
        "status": "clean",
        "clients": None,
        "providerBridge": None,
        "providerFixtureStopped": False,
        "provisionerResourcesReleased": [],
        "clipboard": {
            "fixtureSeeded": False,
            "fixtureRoundTrip": False,
            "restored": False,
        },
        "failures": [],
    }

    try:
        native_adapter = create_native_desktop_adapter()
        original_clipboard = native_adapter.read_clipboard()
        manifest = provisioner.provision(AGENT_V2_GOVERNED_TOOL_GATE)
        require(
            manifest.state.value == "FIXTURE_READY",
            (
                "J03 provisioning did not become ready: "
                f"{manifest.blocked_reason or manifest.state.value}"
            ),
        )
        provider_fixture.start()
        provider_base_url = provider_bridge.start(
            provider_fixture.port,
            artifact_run_id,
        )
        runtime_pair = FoundationRuntimePair.from_manifest(
            _build_client_manifest(manifest.to_dict()),
            profile_env=profile_env,
            startup_timeout=900,
        )
        client = runtime_pair.native
        expected_actor_id = resolve_operation_scenario_actor(profile_env)
        seeded_identity = seed_native_actor_identity(
            fixture_root=OPERATION_SCENARIO_IDENTITY_FIXTURE,
            target_root=client.actor_identity_root,
            station_url=profile_env["PT_STATION_URL"],
            profile=PROFILE,
            account=OPERATION_SCENARIO_ACTOR_ACCOUNT,
            expected_actor_id=expected_actor_id,
        )
        client.start()
        login = authenticate_native_client(
            client,
            profile_env,
            profile=PROFILE,
            account=OPERATION_SCENARIO_ACTOR_ACCOUNT,
        )
        require(
            login["actorId"] == expected_actor_id,
            "Native actor differs from the provisioned fixture",
        )
        identity_enrollment = confirm_native_actor_identity_enrollment(
            client,
            actor_id=str(login["actorId"]),
        )
        identity_metadata = persist_native_actor_identity(
            source_root=client.actor_identity_root,
            fixture_root=OPERATION_SCENARIO_IDENTITY_FIXTURE,
            station_url=profile_env["PT_STATION_URL"],
            actor_id=str(login["actorId"]),
            station_accepted=identity_enrollment["accepted"] is True,
            profile=PROFILE,
            account=OPERATION_SCENARIO_ACTOR_ACCOUNT,
            allow_actor_rebinding=True,
        )
        native_adapter.write_clipboard(FIXTURE_CLIPBOARD_BYTES)
        fixture_round_trip = (
            native_adapter.read_clipboard() == FIXTURE_CLIPBOARD_BYTES
        )
        cleanup["clipboard"]["fixtureSeeded"] = True
        cleanup["clipboard"]["fixtureRoundTrip"] = fixture_round_trip
        require(fixture_round_trip, "clipboard fixture did not round-trip")
        sample_id = f"mca-j03-{artifact_run_id}"
        journey = client.harness(
            "runGovernedToolDevelopment",
            {
                "sampleId": sample_id,
                "providerBaseUrl": provider_base_url,
                "providerApiKey": provider_fixture.api_key,
            },
            timeout=900,
        )
        require(
            isinstance(journey, Mapping),
            "V2-J03 Harness returned invalid evidence",
        )
        provider_requests = provider_fixture.snapshot()
        assertions = evaluate_governed_tool(journey, provider_requests)
        capture = {
            "identityFixture": identity_fixture_evidence(
                identity_metadata,
                reused=seeded_identity is not None,
            ),
            "identityEnrollment": identity_enrollment,
            "providerFixture": {
                "requestCount": len(provider_requests),
                "requests": provider_requests,
                "tunnel": {
                    "reversePort": provider_bridge.reverse_port,
                    "bridgePort": provider_bridge.bridge_port,
                },
            },
            "journey": dict(journey),
        }
    except BaseException as error:
        primary_error = error
    finally:
        if native_adapter is not None and original_clipboard is not None:
            try:
                native_adapter.write_clipboard(original_clipboard)
                cleanup["clipboard"]["restored"] = (
                    native_adapter.read_clipboard() == original_clipboard
                )
                if not cleanup["clipboard"]["restored"]:
                    cleanup["status"] = "failed"
                    cleanup["failures"].append(
                        "clipboard fixture restoration did not round-trip"
                    )
            except BaseException as error:
                cleanup["status"] = "failed"
                cleanup["failures"].append(
                    "clipboard fixture restoration: "
                    f"{type(error).__name__}: {error}"
                )
        if runtime_pair is not None:
            try:
                cleanup["nativeRuntimeLogs"] = copy_native_runtime_logs(
                    runtime_pair.native,
                    artifact_dir,
                )
            except BaseException as error:
                cleanup["status"] = "failed"
                cleanup["failures"].append(
                    "Native runtime log capture: "
                    f"{type(error).__name__}: {error}"
                )
            try:
                cleanup["clients"] = cleanup_clients(runtime_pair)
                if cleanup["clients"].get("status") != "clean":
                    cleanup["status"] = "failed"
                    cleanup["failures"].append("client runtime cleanup failed")
            except BaseException as error:
                cleanup["status"] = "failed"
                cleanup["failures"].append(
                    f"client runtime cleanup: {type(error).__name__}: {error}"
                )
        try:
            cleanup["providerBridge"] = provider_bridge.stop()
            if cleanup["providerBridge"].get("status") != "clean":
                cleanup["status"] = "failed"
                cleanup["failures"].append("provider bridge cleanup failed")
        except BaseException as error:
            cleanup["status"] = "failed"
            cleanup["failures"].append(
                f"provider bridge cleanup: {type(error).__name__}: {error}"
            )
        try:
            provider_fixture.stop()
            cleanup["providerFixtureStopped"] = True
        except BaseException as error:
            cleanup["status"] = "failed"
            cleanup["failures"].append(
                f"provider fixture cleanup: {type(error).__name__}: {error}"
            )
        try:
            cleanup["provisionerResourcesReleased"] = list(
                provisioner.cleanup()
            )
        except BaseException as error:
            cleanup["status"] = "failed"
            cleanup["failures"].append(
                f"provisioner cleanup: {type(error).__name__}: {error}"
            )

    result_name = (
        "PASS"
        if primary_error is None
        and assertions
        and all(assertions.values())
        and cleanup["status"] == "clean"
        else "FAIL"
    )
    station = manifest.services.get("station") if manifest is not None else None
    result = {
        "artifactKind": "development-functional-result",
        "schemaVersion": 1,
        "artifactRunId": artifact_run_id,
        "workItemId": WORK_ITEM_ID,
        "journeyId": JOURNEY_ID,
        "verificationClass": "FUNCTIONAL_CHECK",
        "result": result_name,
        "source": source_identity(ROOT),
        "runtimeIdentity": {
            "profile": PROFILE,
            "stationDeploymentEnvironment": deployment_environment,
            "stationBuildCommit": station.live_commit if station else "",
            "clientRuntime": "native-tauri",
            "actorAccount": OPERATION_SCENARIO_ACTOR_ACCOUNT,
        },
        "assertions": assertions,
        "capture": capture,
        "failure": (
            []
            if primary_error is None
            else [{
                "type": type(primary_error).__name__,
                "message": str(primary_error)[:4096],
            }]
        ),
        "cleanup": cleanup,
        "durationMs": int((time.monotonic() - started_at) * 1000),
    }
    result_path = artifact_dir / "result.json"
    result_path.write_text(
        json.dumps(result, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    attestation_run.close()
    shutil.rmtree(attestation_root, ignore_errors=True)
    sys.stdout.write(f"{result_path}\n")
    if primary_error is not None:
        traceback.print_exception(
            type(primary_error),
            primary_error,
            primary_error.__traceback__,
        )
    return 0 if result_name == "PASS" else 1


if __name__ == "__main__":
    if sys.argv[1:] == ["--formal-candidate"]:
        from tooling.acceptance.gates.agent.governed_tool_candidate import (
            main as candidate_main,
        )

        raise SystemExit(candidate_main())
    if sys.argv[1:]:
        raise SystemExit("usage: governed_tool_development.py [--formal-candidate]")
    raise SystemExit(main())
