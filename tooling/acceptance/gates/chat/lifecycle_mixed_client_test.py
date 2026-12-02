from __future__ import annotations

import copy
from dataclasses import replace
import hashlib
import json
import unittest
from unittest.mock import ANY, MagicMock, call, patch

from tooling.acceptance.core import EnvironmentContract, GateError
from tooling.acceptance.core._paths import ENVIRONMENTS_DIR, REPO_ROOT
from tooling.acceptance.gates.chat.lifecycle_call_resolution import (
    CallResolutionGate,
)
from tooling.acceptance.gates.chat.mixed_native_runtime import (
    MixedClientIdentity,
    MixedNativeRuntime,
)
from tooling.acceptance.gates.chat.mixed_native_text import (
    MixedNativeText,
    _projected_mobile_message_id,
    exchange_mobile_pair_text,
)
from tooling.acceptance.provisioners import (
    ChatMixedNativeProvisioner,
    get_provisioner,
)
from tooling.acceptance.provisioners.mobile_simulator import (
    CHAT_MIXED_NATIVE_GATE_IDS,
    CHAT_MIXED_NATIVE_HARNESS_ACTIONS,
    SIMULATOR_APPIUM_CAPABILITY_ID,
)


class MixedClientAcceptanceContractTest(unittest.TestCase):
    @staticmethod
    def _mobile_projection_runtime() -> MixedNativeRuntime:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.client_specs = {"ios": {"runtime": "native-ios"}}
        runtime.call_action = MagicMock()
        return runtime

    def test_mobile_message_reads_select_id_and_count_all_duplicates(self) -> None:
        runtime = self._mobile_projection_runtime()
        runtime.call_action.side_effect = lambda _client, action, _payload: (
            {"messages": {"conversation": [
                {"messageId": "target"}, {"messageId": "target"},
            ]}}
            if action == "messaging.projection.read" else {}
        )
        self.assertEqual(
            runtime.message_projection("ios", "conversation", "target", kind="direct"),
            {"messageId": "target"},
        )
        self.assertEqual(
            runtime.message_occurrences("ios", "conversation", "target", kind="direct"), 2,
        )
        self.assertEqual(runtime.call_action.call_args_list, [
            call("ios", "messaging.reconcile", {}),
            call("ios", "messaging.projection.read", {
                "conversationId": "conversation", "messageId": "target",
            }),
        ] * 2)

    def test_mobile_conversation_reads_exclude_history(self) -> None:
        runtime = self._mobile_projection_runtime()
        conversation = {"conversationId": "conversation", "kind": 1, "active": True}
        runtime.call_action.side_effect = lambda _client, action, _payload: (
            {"conversations": [conversation]}
            if action == "messaging.projection.read" else {}
        )
        runtime.wait_until = lambda predicate, _description, **_kwargs: predicate()
        self.assertEqual(
            runtime.wait_for_conversation(
                "ios", "conversation", kind="direct", timeout_seconds=1,
            ), conversation,
        )
        self.assertEqual(
            runtime.conversation_snapshot("ios", "conversation", kind="direct"),
            conversation,
        )
        self.assertEqual(runtime.call_action.call_args_list, [
            call("ios", "messaging.reconcile", {}),
            call("ios", "messaging.projection.read", {
                "conversationId": "conversation", "includeMessages": False,
            }),
        ] * 2)

    def test_mobile_text_discovery_selects_exact_text_and_rejects_duplicates(self) -> None:
        runtime = self._mobile_projection_runtime()
        rows = [{"messageId": "first", "plaintext": " exact text "}]
        runtime.call_action.return_value = {"messages": {"conversation": rows}}
        self.assertEqual(
            _projected_mobile_message_id(runtime, "ios", "conversation", " exact text "),
            "first",
        )
        runtime.call_action.assert_called_once_with(
            "ios", "messaging.projection.read", {
                "conversationId": "conversation", "messageText": " exact text ",
            },
        )
        rows.append({"messageId": "second", "plaintext": " exact text "})
        with self.assertRaisesRegex(GateError, "multiple message identities"):
            _projected_mobile_message_id(runtime, "ios", "conversation", " exact text ")

    @staticmethod
    def _native_text_test_runtime() -> MagicMock:
        runtime = MagicMock()

        def check(predicate, description, **_kwargs):
            value = predicate()
            if not value:
                raise GateError(description)
            return value

        runtime.wait_until.side_effect = check
        return runtime

    def test_mobile_pair_requires_reverse_receiver_view_before_capture(self) -> None:
        runtime = self._native_text_test_runtime()
        runtime.call_action.side_effect = [
            {"messages": {"group-id": [
                {"messageId": "forward-id", "plaintext": "mobile-proof-group-forward"},
            ]}},
            {"messages": {"group-id": [
                {"messageId": "reverse-id", "plaintext": "mobile-proof-group-reverse"},
            ]}},
        ]

        def observe(client_id, selector, **_kwargs):
            # A stale hidden row with the right message ID cannot prove delivery.
            hidden = client_id == "ios-b" and ".peer[data-message-ulid=\"forward-id\"]" in selector
            missing = client_id == "ios-a" and ".peer[data-message-ulid=\"reverse-id\"]" in selector
            return {"found": not missing, "visible": not (hidden or missing), "matched": True}

        with patch(
            "tooling.acceptance.gates.chat.mixed_native_text.MobileChatSurface.open",
        ), patch(
            "tooling.acceptance.gates.chat.mixed_native_text.MobileChatSurface.write",
        ), patch(
            "tooling.acceptance.gates.chat.mixed_native_text.MobileChatSurface.send",
        ), patch(
            "tooling.acceptance.gates.chat.mixed_native_text._exercise_typing",
        ):
            runtime.mobile_binding.semantic_observe.side_effect = observe
            with self.assertRaisesRegex(GateError, "ios-b visible message forward-id"):
                exchange_mobile_pair_text(
                    runtime, first_id="ios-a", second_id="ios-b", conversation_id="group-id",
                    kind="group", sample="proof", timeout_seconds=1,
                )
            runtime.mobile_binding.capture_screenshot.assert_not_called()

            runtime.call_action.reset_mock()
            runtime.call_action.side_effect = [
                {"messages": {"group-id": [
                    {"messageId": "forward-id", "plaintext": "mobile-proof-group-forward"},
                ]}},
                {"messages": {"group-id": [
                    {"messageId": "reverse-id", "plaintext": "mobile-proof-group-reverse"},
                ]}},
            ]
            runtime.mobile_binding.semantic_observe.side_effect = (
                lambda client_id, selector, **_kwargs: {
                    "found": True, "matched": True,
                    "visible": not (
                        client_id == "ios-a" and '.peer[data-message-ulid="reverse-id"]' in selector
                    ),
                }
            )
            with self.assertRaisesRegex(GateError, "ios-a visible message reverse-id"):
                exchange_mobile_pair_text(
                    runtime, first_id="ios-a", second_id="ios-b", conversation_id="group-id",
                    kind="group", sample="proof", timeout_seconds=1,
                )
        self.assertEqual(runtime.mobile_binding.capture_screenshot.call_args_list, [
            call("ios-a", "proof-group-forward"), call("ios-b", "proof-group-forward"),
        ])
        self.assertEqual(
            {entry.args[1] for entry in runtime.call_action.call_args_list},
            {"messaging.projection.read"},
        )

    def test_mixed_native_text_rejects_duplicate_desktop_rows(self) -> None:
        runtime = self._native_text_test_runtime()
        gate = MagicMock()
        journey = MixedNativeText(runtime, gate, desktop_id="d", mobile_id="m", timeout_seconds=1)
        runtime.desktop_session.return_value.execute_script.return_value = ["one", "another"]
        with patch.object(journey, "open"), patch.object(journey, "_write"), patch.object(journey, "_desktop_click"), patch(
            "tooling.acceptance.gates.chat.mixed_native_text._exercise_typing",
        ):
            with self.assertRaisesRegex(GateError, "one unique message"):
                journey.exchange("group-id", "group", sample="proof")
        runtime.call_action.assert_not_called()
        gate.save_screenshot.assert_not_called()

    def test_failed_receiver_capture_preserves_failure_and_does_not_reconcile(self) -> None:
        for broken_capture in (False, True):
            with self.subTest(broken_capture=broken_capture):
                runtime = self._native_text_test_runtime()
                gate = MagicMock()
                gate.report.runtime = {}
                journey = MixedNativeText(
                    runtime, gate, desktop_id="d", mobile_id="m", timeout_seconds=1,
                )
                events = []
                failure = GateError("original receiver-visible failure")

                def wait_message(*_args, **_kwargs):
                    self.assertEqual(events, [])
                    events.append("failed-assertion")
                    raise failure

                def capture_dom(*_args):
                    events.append("mobile-dom")
                    if broken_capture:
                        raise RuntimeError("capture unavailable")
                    return MagicMock()

                def read(client_id, action, payload):
                    self.assertEqual(events, ["failed-assertion", "mobile-dom"])
                    self.assertEqual(payload["messageId"], "message-id")
                    return {"clientId": client_id, "action": action}

                runtime.mobile_binding.capture_web_dom.side_effect = capture_dom
                runtime.call_action.side_effect = read
                with patch.object(journey, "open"), patch.object(
                    journey, "send_desktop", return_value="message-id",
                ), patch.object(
                    journey.mobile, "wait_message", side_effect=wait_message,
                ), patch(
                    "tooling.acceptance.gates.chat.mixed_native_text._exercise_typing",
                ):
                    with self.assertRaises(GateError) as caught:
                        journey.exchange("conversation-id", "direct", sample="proof")
                self.assertIs(caught.exception, failure)
                runtime.wait_for_message.assert_not_called()
                self.assertEqual(runtime.call_action.call_args_list, [
                    call("m", "messaging.projection.read", {
                        "conversationId": "conversation-id", "messageId": "message-id",
                    }),
                    call("d", "interactionProjection", {
                        "conversationId": "conversation-id", "messageId": "message-id",
                        "kind": "friend",
                    }),
                ])
                diagnostic, = gate.report.runtime["failedChatDiagnostics"]
                self.assertTrue(diagnostic["supportingDiagnosticOnly"])
                if broken_capture:
                    self.assertEqual(
                        diagnostic["mobileDom"]["captureError"],
                        "RuntimeError: capture unavailable",
                    )
                gate.save_screenshot.assert_called_once()
                runtime.mobile_binding.capture_screenshot.assert_called_once()

    def test_failed_typing_capture_preserves_failure_without_sending(self) -> None:
        for broken_capture in (False, True):
            with self.subTest(broken_capture=broken_capture):
                runtime = self._native_text_test_runtime()
                gate = MagicMock()
                gate.report.runtime = {}
                journey = MixedNativeText(
                    runtime, gate, desktop_id="d", mobile_id="m", timeout_seconds=1,
                )
                failure = GateError("original visible typing failure")
                if broken_capture:
                    runtime.mobile_binding.capture_web_dom.side_effect = RuntimeError(
                        "capture unavailable",
                    )
                with patch.object(journey, "open"), patch.object(
                    journey, "send_desktop",
                ) as send, patch(
                    "tooling.acceptance.gates.chat.mixed_native_text._exercise_typing",
                    side_effect=failure,
                ):
                    with self.assertRaises(GateError) as caught:
                        journey.exchange("conversation-id", "group", sample="proof")
                self.assertIs(caught.exception, failure)
                send.assert_not_called()
                runtime.wait_for_message.assert_not_called()
                self.assertEqual(runtime.call_action.call_args_list, [
                    call("m", "messaging.projection.read", {"conversationId": "conversation-id"}),
                    call("d", "typingProjection", {"conversationId": "conversation-id"}),
                ])
                diagnostic, = gate.report.runtime["failedChatDiagnostics"]
                self.assertEqual(diagnostic["failureStage"], "typing")
                self.assertNotIn("messageId", diagnostic)
                self.assertTrue(diagnostic["supportingDiagnosticOnly"])
                if broken_capture:
                    self.assertEqual(
                        diagnostic["mobileDom"]["captureError"],
                        "RuntimeError: capture unavailable",
                    )
                gate.save_screenshot.assert_called_once()
                runtime.mobile_binding.capture_screenshot.assert_called_once()

    def test_conversation_draft_proof_rejects_cross_talk_and_restores_originals(self) -> None:
        for cross_talk in (False, True):
            with self.subTest(cross_talk=cross_talk):
                runtime = self._native_text_test_runtime()
                gate = MagicMock()
                journey = MixedNativeText(
                    runtime, gate, desktop_id="d", mobile_id="m", timeout_seconds=1,
                )
                drafts = {"direct-id": "existing direct draft", "group-id": "existing group draft"}
                originals = dict(drafts)
                active = {"id": ""}
                visits = {"direct-id": 0, "group-id": 0}

                def open_conversation(conversation_id, _kind):
                    active["id"] = conversation_id
                    visits[conversation_id] += 1

                def read_draft(conversation_id):
                    self.assertEqual(active["id"], conversation_id)
                    if cross_talk and conversation_id == "direct-id" and visits[conversation_id] == 2:
                        return drafts["group-id"]
                    return drafts[conversation_id]

                def write_draft(client_id, text):
                    self.assertEqual(client_id, "d")
                    drafts[active["id"]] = text

                with patch.object(journey, "open", side_effect=open_conversation), patch.object(
                    journey, "_desktop_draft", side_effect=read_draft,
                ), patch.object(journey, "_write", side_effect=write_draft):
                    if cross_talk:
                        with self.assertRaisesRegex(GateError, "own draft restored"):
                            journey.prove_desktop_draft_isolation(
                                "direct-id", "group-id", sample="proof",
                            )
                        gate.save_screenshot.assert_not_called()
                    else:
                        result = journey.prove_desktop_draft_isolation(
                            "direct-id", "group-id", sample="proof",
                        )
                        self.assertEqual(result["direct"]["visibleDraft"], "proof-direct-draft")
                        self.assertEqual(result["group"]["visibleDraft"], "proof-group-draft")
                        self.assertEqual(gate.save_screenshot.call_count, 2)
                self.assertEqual(drafts, originals)
                runtime.call_action.assert_not_called()

    def test_mobile_media_requires_both_rtp_directions_and_video_decode(self) -> None:
        for kind, invalid in (
            ("audio", ""), ("video", ""), ("audio", "bytesReceived"),
            ("audio", "packetsSent"), ("video", "framesDecoded"),
            ("video", "framesEncoded"), ("video", "callId"), ("audio", "remoteTracks"),
            ("audio", "duplicateAudio"), ("audio", "pausedAudio"),
            ("audio", "audioPlayback"), ("video", "unboundLocalVideo"),
            ("video", "videoDimensions"), ("video", "videoPlayback"),
            ("video", "unmutedVideo"), ("video", "hiddenVideo"),
            ("video", "desktopUnboundLocalVideo"),
        ):
            with self.subTest(kind=kind, invalid=invalid):
                counters = {key: 10 for key in (
                    "bytesSent", "bytesReceived", "packetsSent", "packetsReceived", "framesEncoded", "framesDecoded",
                )}
                before = {
                    "callId": "call-1", "connectionState": "connected",
                    "media": {"audio": dict(counters), "video": dict(counters)},
                    "presentation": {
                        "audibleRemoteCount": 1,
                        "remoteAudio": [{"bound": True, "muted": False, "paused": False,
                                         "currentTime": 1}],
                        "localVideo": [], "remoteVideo": [],
                    },
                }
                if kind == "video":
                    video = {"bound": True, "muted": True, "paused": False,
                             "readyState": 4, "currentTime": 1,
                             "videoWidth": 640, "videoHeight": 480, "width": 160, "height": 120}
                    for role in ("localVideo", "remoteVideo"):
                        before["presentation"][role] = [dict(video)]
                after = copy.deepcopy(before)
                for media in after["media"].values():
                    for key in media:
                        media[key] += 1
                for role in ("remoteAudio", "localVideo", "remoteVideo"):
                    for element in after["presentation"][role]:
                        element["currentTime"] += 1
                mobile_after = copy.deepcopy(after)
                tracks = [{"kind": media_kind, "readyState": "live"} for media_kind in ("audio", "video")]
                snapshot = {"callId": "call-1", "state": "active_here",
                            "localTracks": tracks, "remoteTracks": tracks}
                mobile_snapshot = copy.deepcopy(snapshot)
                if invalid == "callId":
                    mobile_after["callId"] = "other-call"
                elif invalid == "remoteTracks":
                    mobile_snapshot["remoteTracks"] = []
                elif invalid == "duplicateAudio":
                    mobile_after["presentation"]["audibleRemoteCount"] = 2
                elif invalid == "pausedAudio":
                    mobile_after["presentation"]["remoteAudio"][0]["paused"] = True
                elif invalid == "audioPlayback":
                    mobile_after["presentation"]["remoteAudio"][0]["currentTime"] = 1
                elif invalid == "unboundLocalVideo":
                    mobile_after["presentation"]["localVideo"][0]["bound"] = False
                elif invalid == "desktopUnboundLocalVideo":
                    after["presentation"]["localVideo"][0]["bound"] = False
                elif invalid == "videoDimensions":
                    mobile_after["presentation"]["remoteVideo"][0]["videoWidth"] = 0
                elif invalid == "videoPlayback":
                    mobile_after["presentation"]["remoteVideo"][0]["currentTime"] = 1
                elif invalid == "unmutedVideo":
                    mobile_after["presentation"]["remoteVideo"][0]["muted"] = False
                elif invalid == "hiddenVideo":
                    mobile_after["presentation"]["remoteVideo"][0]["width"] = 0
                elif invalid:
                    mobile_after["media"][kind][invalid] = 10
                stats_reads: dict[str, int] = {}

                class Runtime:
                    @staticmethod
                    def call_action(client_id, action, _payload):
                        if action == "callSnapshot":
                            return {"snapshot": mobile_snapshot if client_id == "sim-ios" else snapshot}
                        stats_reads[client_id] = stats_reads.get(client_id, 0) + 1
                        return before if stats_reads[client_id] == 1 else (
                            mobile_after if client_id == "sim-ios" else after
                        )

                gate = object.__new__(CallResolutionGate)
                gate.runtime = Runtime()
                gate.ptids = {"desktop-alice": "ptid:alice", "sim-ios": "ptid:bob"}

                def wait_once(predicate, *_args):
                    value = predicate()
                    if value is None:
                        raise GateError("RTP observation rejected")
                    return value

                with patch("tooling.acceptance.gates.chat.lifecycle_call_resolution.wait_until",
                           side_effect=wait_once):
                    if invalid:
                        with self.assertRaisesRegex(GateError, "RTP observation rejected"):
                            gate.progressing_media("call-1", kind)
                    else:
                        value = gate.progressing_media("call-1", kind)
                        self.assertEqual(value["after"]["sim-ios"], mobile_after)
    def search_runtime(self) -> MixedNativeRuntime:
        binding = MagicMock()
        binding.finalize_cleanup.return_value = {
            "portsReleased": True, "processesReleased": True,
            "storageReleased": True, "logsReleased": True, "cleanupErrors": [],
        }
        manifest = {
            "environmentId": "chat-mobile-search-simulator",
            "clients": [
                {"id": "desktop-author", "runtime": "native-tauri", "actor": "eve",
                 "required_service_roles": ["station"],
                 "service_bindings": {"station": {"service_id": "station", "required_kind": "station"}}},
                {"id": "sim-ios", "runtime": "tauri-ios-simulator", "actor": "alice",
                 "required_service_roles": ["station"],
                 "service_bindings": {"station": {"service_id": "station", "required_kind": "station"}}},
            ],
        }
        return MixedNativeRuntime(
            gate_id="social-content-search-mobile-native-e2e",
            manifest=manifest, actor_manifest={}, desktop_binding=binding,
        )

    def test_desktop_only_consumer_does_not_acquire_declared_mobile_sessions(self) -> None:
        with patch(
            "tooling.acceptance.gates.chat.mixed_native_runtime."
            "MobileSimulatorRuntimeBinding.from_environment",
        ) as factory:
            runtime = self.search_runtime()
            result = runtime.cleanup()
        factory.assert_not_called()
        self.assertIsNone(runtime.mobile_binding)
        self.assertEqual([], result["cleanupErrors"])

    def test_mobile_binding_is_acquired_once_when_first_used(self) -> None:
        with patch(
            "tooling.acceptance.gates.chat.mixed_native_runtime."
            "MobileSimulatorRuntimeBinding.from_environment",
        ) as factory:
            runtime = self.search_runtime()
            self.assertIs(factory.return_value, runtime._required_mobile_binding())
            self.assertIs(factory.return_value, runtime._required_mobile_binding())
        factory.assert_called_once_with(gate_id="social-content-search-mobile-native-e2e")

    def test_search_source_uses_exact_snapshot_and_original_native_verifier(self) -> None:
        runtime = self.search_runtime()
        source = {"commit": "a" * 40, "workspaceDigest": "sha256:" + "b" * 64}
        runtime.manifest["source"] = dict(source)
        runtime.manifest["services"] = {"station": {
            "kind": "station", "endpoint": "http://station.invalid",
            "workspaceDigest": "clean", "liveCommit": source["commit"],
            "protocolDigest": "d" * 64,
        }}
        runtime.desktop_sessions["desktop-author"] = object()
        cell = {
            "artifactKind": "acceptance-runtime-cell-manifest",
            "gateId": runtime.gate_id, "cellId": "desktop-macos-native",
            "runId": "source-bound-cell", "state": "LEASED",
            "source": {**source, "binarySha256": "c" * 64},
        }
        runtime.desktop_binding.cell_id = "desktop-macos-native"
        runtime.desktop_binding.runtime_identity.return_value = cell
        runtime.desktop_binding.binary_identity.return_value = {
            "sourceCommit": source["commit"], "workspaceDigest": source["workspaceDigest"],
            "sha256": "c" * 64,
        }
        with (
            patch("tooling.acceptance.gates.chat.mixed_native_runtime.source_identity",
                  return_value=source),
            patch("tooling.acceptance.gates.chat.mixed_native_runtime.source_proto_digest",
                  return_value="d" * 64),
            patch("tooling.acceptance.gates.chat.mixed_native_runtime.read_station_version",
                  return_value={"build_commit": source["commit"]}),
            patch("tooling.acceptance.gates.chat.native_support.subprocess.run") as station_inputs,
        ):
            station_inputs.return_value.stdout = ""
            identity = runtime.source_identity()
            self.assertEqual(source, identity["orchestrator"])
            self.assertIsNone(identity["mobileRuntimeCell"])
            cell["source"]["workspaceDigest"] = "sha256:" + "e" * 64
            with self.assertRaises(GateError):
                runtime.source_identity()
            cell["source"]["workspaceDigest"] = source["workspaceDigest"]
            cell["source"]["binarySha256"] = "f" * 64
            with self.assertRaises(GateError):
                runtime.source_identity()
            cell["source"]["binarySha256"] = "c" * 64
            runtime.manifest["services"]["station"]["protocolDigest"] = "f" * 64
            with self.assertRaises(GateError):
                runtime.source_identity()
            runtime.manifest["services"]["station"]["protocolDigest"] = "d" * 64
            station_inputs.return_value.stdout = " M apps/station/build-input.go"
            with self.assertRaisesRegex(GateError, "build inputs are not covered"):
                runtime.source_identity()

    def test_environment_declares_desktop_mobile_topology(self) -> None:
        contract = EnvironmentContract.from_yaml(
            ENVIRONMENTS_DIR / "chat-mixed-native.yaml"
        )
        clients = {client.id: client for client in contract.clients}

        self.assertEqual(contract.id, "chat-mixed-native")
        self.assertEqual(
            {client.runtime for client in clients.values()},
            {"native-tauri", "tauri-ios-simulator"},
        )
        self.assertEqual(
            clients["desktop-alice"].service_bindings[
                "station"
            ].service_id,
            clients["sim-ios-peer"].service_bindings[
                "station"
            ].service_id,
        )
        self.assertEqual(
            clients["desktop-bob"].service_bindings["station"].service_id,
            clients["sim-ios"].service_bindings["station"].service_id,
        )
        self.assertEqual(
            clients["desktop-bob"].actor,
            clients["sim-ios"].actor,
        )
        self.assertEqual(
            clients["desktop-bob-peer"].actor,
            clients["desktop-bob"].actor,
        )
        provisioner = get_provisioner(
            contract,
            station_profiles={
                "station-primary": "four",
                "station-secondary": "chat-native-disposable",
            },
        )
        self.assertIsInstance(provisioner, ChatMixedNativeProvisioner)
        overlay = provisioner._load_overlay()
        multi_device_clients = {
            client.id: client
            for client in provisioner._clients_for_gate(
                "chat-lifecycle-mixed-client-multi-device-e2e",
                overlay,
            )
        }
        self.assertEqual(
            multi_device_clients["desktop-alice"]
            .service_bindings["station"].service_id,
            "station-secondary",
        )
        self.assertEqual(
            multi_device_clients["desktop-bob"]
            .service_bindings["station"].service_id,
            "station-secondary",
        )
        self.assertEqual(
            multi_device_clients["sim-ios"]
            .service_bindings["station"].service_id,
            "station-secondary",
        )
        same_station_clients = {
            client.id: client
            for client in provisioner._clients_for_gate(
                "chat-lifecycle-mixed-client-same-station-e2e",
                overlay,
            )
        }
        self.assertEqual(
            same_station_clients["desktop-alice"]
            .service_bindings["station"].service_id,
            "station-primary",
        )
        suite_clients = {
            client.id: client
            for client in provisioner._clients_for_gate(
                "station-access-session-class-suite-e2e",
                overlay,
            )
        }
        self.assertEqual(
            set(suite_clients),
            {
                "desktop-alice",
                "desktop-bob",
                "desktop-bob-peer",
                "sim-ios",
                "sim-ios-peer",
            },
        )
        self.assertEqual(
            {client.actor for client in suite_clients.values()},
            {"alice", "bob"},
        )
        self.assertEqual(
            {
                client.service_bindings["station"].service_id
                for client in suite_clients.values()
            },
            {"station-primary"},
        )

    def test_catalog_uses_typed_ephemeral_mobile_capability(self) -> None:
        catalog = json.loads(
            (REPO_ROOT / "tooling" / "acceptance" / "gates.yaml").read_text(
                encoding="utf-8"
            )
        )["gates"]
        for gate_id in CHAT_MIXED_NATIVE_GATE_IDS:
            with self.subTest(gate_id=gate_id):
                gate = catalog[gate_id]
                self.assertEqual(gate["environment"], "chat-mixed-native")
                self.assertEqual(gate["provisioner"], "chat-mixed-native")
                self.assertNotIn("command", gate)
                self.assertEqual(
                    gate["ephemeralCapabilities"],
                    [SIMULATOR_APPIUM_CAPABILITY_ID],
                )

    def test_gate_sources_have_no_deferred_runtime_placeholders(self) -> None:
        for path in (
            "lifecycle_call_resolution.py",
            "lifecycle_mixed_client_same_station.py",
            "lifecycle_mixed_client_cross_station.py",
            "lifecycle_mixed_client_multi_device.py",
            "lifecycle_mixed_client_group_mls.py",
        ):
            with self.subTest(path=path):
                source = (
                    REPO_ROOT
                    / "tooling"
                    / "acceptance"
                    / "gates"
                    / "chat"
                    / path
                ).read_text(encoding="utf-8")
                self.assertNotIn("awaiting-runtime", source)
                self.assertNotIn("runtime verification deferred", source)
                self.assertIn("MixedNativeRuntime", source)
                self.assertIn("REPORT_PATH = None", source)

    def test_chat_child_actions_are_environment_declared(self) -> None:
        payload = json.loads(
            (
                ENVIRONMENTS_DIR / "chat-mixed-native.yaml"
            ).read_text(encoding="utf-8")
        )
        self.assertEqual(
            set(payload["harness"]["required_actions"]),
            CHAT_MIXED_NATIVE_HARNESS_ACTIONS,
        )

    def test_mobile_device_authority_is_digest_projected(self) -> None:
        result = ChatMixedNativeProvisioner._project_chat_harness_result(
            "callResolutionState",
            {
                "deviceId": "device-a",
                "winningDeviceId": "device-b",
                "nested": [{"device_id": "device-c"}],
            },
        )

        self.assertEqual(
            result,
            {
                "deviceIdentityDigest": hashlib.sha256(
                    b"device-a"
                ).hexdigest(),
                "winningDeviceIdentityDigest": hashlib.sha256(
                    b"device-b"
                ).hexdigest(),
                "nested": [
                    {
                        "deviceIdentityDigest": hashlib.sha256(
                            b"device-c"
                        ).hexdigest()
                    }
                ],
            },
        )
        self.assertEqual(
            ChatMixedNativeProvisioner._project_chat_harness_result(
                "lifecycle.scope.read",
                {"activeActorPtid": None, "deviceId": ""},
            ),
            {"activeActorPtid": None, "deviceId": ""},
        )
        self.assertEqual(
            ChatMixedNativeProvisioner._project_chat_harness_result(
                "social.people.search",
                [{
                    "ptid": "ptid:bob",
                    "federationId": "fed-1",
                    "homeStationPeerId": "station-b",
                }],
            ),
            {
                "entries": [{
                    "ptid": "ptid:bob",
                    "federationId": "fed-1",
                    "homeStationPeerId": "station-b",
                }],
            },
        )
        self.assertEqual(
            MixedNativeRuntime._project_client_result(
                {"winningDeviceId": "device-b"}
            ),
            {
                "winningDeviceIdentityDigest": hashlib.sha256(
                    b"device-b"
                ).hexdigest()
            },
        )

    def test_desktop_reactions_use_the_mixed_client_projection_shape(self) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.client_specs = {
            "desktop-alice": {"runtime": "native-tauri"},
        }
        runtime.call_action = MagicMock(return_value={
            "messageId": "message-1",
            "content": "hello",
            "sequence": 2,
            "reactions": [
                {"actorPtid": "ptid:bob", "emoji": "ack"},
            ],
        })

        projection = runtime.message_projection(
            "desktop-alice",
            "direct-1",
            "message-1",
            kind="direct",
        )

        self.assertEqual(
            projection["reactions"],
            [
                {
                    "actorPtid": "ptid:bob",
                    "emoji": "ack",
                    "reaction": "ack",
                }
            ],
        )

    @patch(
        "tooling.acceptance.gates.chat.mixed_native_runtime."
        "require_runtime_client_service",
        return_value=(
            "station",
            {
                "endpoint": "https://station.invalid/",
                "runtimeIdentity": "station-peer",
            },
        ),
    )
    @patch(
        "tooling.acceptance.gates.chat.mixed_native_runtime.async_harness"
    )
    @patch(
        "tooling.acceptance.gates.chat.mixed_native_runtime."
        "call_async_harness"
    )
    def test_desktop_start_verifies_station_before_credentials(
        self,
        station_harness: MagicMock,
        chat_harness: MagicMock,
        _runtime_service: MagicMock,
    ) -> None:
        events: list[str] = []
        binding_attempts = 0
        station_results = {
            "configureStation": {
                "configured": True,
                "activeUrl": "https://station.invalid",
                "boundUrl": "https://station.invalid",
                "bindingPhase": "access_gate",
                "activeStationPeerId": "station-peer",
            },
            "identityState": {"authenticated": False, "actorPtid": ""},
            "loginWithPassword": {
                "authenticated": True,
                "actorPtid": "ptid:bob",
            },
            "bindingState": {
                "phase": "bound",
                "activeUrl": "https://station.invalid",
            },
        }
        scope_states = iter(
            (
                {
                    "authenticated": False,
                    "bindingPhase": "binding",
                    "actorPtid": "",
                    "deviceId": "",
                    "stationPeerId": "station-peer",
                },
                {
                    "authenticated": True,
                    "bindingPhase": "bound",
                    "actorPtid": "ptid:bob",
                    "deviceId": "desktop-device",
                    "stationPeerId": "station-peer",
                },
            )
        )

        def station_result(
            _session: object,
            method: str,
            *_args: object,
            **_kwargs: object,
        ) -> dict[str, object]:
            nonlocal binding_attempts
            events.append(f"station:{method}")
            if method == "scopeState":
                return next(scope_states)
            if method == "bindingState":
                binding_attempts += 1
                if binding_attempts == 1:
                    raise RuntimeError("renderer transition replaced the callback")
            return station_results[method]

        station_harness.side_effect = station_result
        chat_harness.side_effect = lambda _session, method, *_args, **_kwargs: (
            events.append(f"chat:{method}")
            or {
                "identityState": {"authenticated": False, "actorPtid": ""},
                "loginWithPassword": {"authenticated": True},
                "hydrateActiveActor": {"actorPtid": "ptid:bob"},
            }[method]
        )
        session = MagicMock()
        session.get_current_url.side_effect = (
            "tauri://localhost",
            AssertionError("native URL must be checked before login"),
        )
        identity = MixedClientIdentity(
            client_id="desktop-bob",
            actor="bob",
            runtime="desktop-macos-native",
            station_service_id="station",
            station_peer_id="station-peer",
            ptid="ptid:bob",
            account_ref="station-account:bob",
            federation_id="fed-1",
            device_id=hashlib.sha256(b"desktop-device").hexdigest(),
        )
        runtime = object.__new__(MixedNativeRuntime)
        runtime.desktop_binding = MagicMock()
        runtime.desktop_binding.create_bound_session.return_value = session
        runtime.desktop_binding.proof_refs.return_value = ({"path": "binding"},)
        runtime.desktop_sessions = {}
        runtime.client_specs = {
            "desktop-bob": {
                "actor": "bob",
                "runtime": "native-tauri",
            },
        }
        runtime.gate_id = "station-access-auth-e2e"
        runtime.desktop_instances = []
        runtime.desktop_lifecycles = MagicMock()
        runtime.access_evidence = {}
        runtime.manifest = {}

        result = runtime._start_desktop(
            "desktop-bob",
            {
                "role": "bob",
                "ptid": "ptid:bob",
                "accountRef": "station-account:bob",
                "federationId": "fed-1",
            },
            window_slot=0,
            window_count=1,
        )

        self.assertEqual(result, identity)
        session.get_current_url.assert_called_once_with()
        chat_harness.assert_not_called()
        self.assertEqual(
            events,
            [
                "station:configureStation",
                "station:identityState",
                "station:loginWithPassword",
                "station:bindingState",
                "station:bindingState",
                "station:scopeState",
                "station:scopeState",
            ],
        )
        self.assertEqual(
            runtime.access_evidence["desktop-bob"]["postAuthentication"]["phase"],
            "bound",
        )

    @staticmethod
    def _desktop_restart_runtime():
        predecessor = object()
        successor = object()
        identity = MixedClientIdentity(
            client_id="desktop-bob",
            actor="bob",
            runtime="desktop-macos-native",
            station_service_id="station",
            station_peer_id="station-peer",
            ptid="ptid:bob",
            account_ref="station-account:bob",
            federation_id="fed-1",
            device_id="desktop-device-digest",
        )
        runtime = object.__new__(MixedNativeRuntime)
        runtime.client_specs = {
            "desktop-bob": {
                "actor": "bob",
                "runtime": "native-tauri",
            },
        }
        runtime.desktop_sessions = {"desktop-bob": predecessor}
        runtime.identities = {"desktop-bob": identity}
        runtime.desktop_binding = MagicMock()
        runtime.desktop_binding.create_bound_session.return_value = successor
        runtime.desktop_instances = []
        runtime.desktop_lifecycles = MagicMock()
        runtime._desktop_identity_action = MagicMock(
            return_value={
                "authenticated": True,
                "actorPtid": "ptid:bob",
            }
        )
        runtime.wait_until = MagicMock(
            side_effect=lambda predicate, _description, **_kwargs: predicate()
        )
        runtime._actor_for_client = MagicMock(
            return_value={"ptid": "ptid:bob"}
        )
        runtime._identity_with_device = MagicMock(return_value=identity)
        return runtime, identity

    def test_desktop_restart_projects_authenticated_state(self) -> None:
        runtime, identity = self._desktop_restart_runtime()

        result = runtime.restart_desktop_session(
            "desktop-bob",
            window_slot=0,
            window_count=1,
        )

        self.assertTrue(result["authenticated"])
        launch = runtime.desktop_binding.create_bound_session.call_args
        self.assertEqual(launch.args[0], "desktop-bob")
        self.assertTrue(launch.args[1].restore_session)
        self.assertEqual(launch.args[1].window_slot, 0)
        self.assertEqual(launch.args[1].window_count, 1)
        self.assertEqual(result["actorPtid"], identity.ptid)
        self.assertEqual(result["stationPeerId"], identity.station_peer_id)
        self.assertEqual(
            result["deviceIdentityDigest"],
            identity.device_id,
        )

    def test_desktop_restart_waits_for_original_endpoint_projection(self) -> None:
        runtime, identity = self._desktop_restart_runtime()
        pending = GateError("authenticated actor has no canonical PTID")
        runtime._identity_with_device.side_effect = [pending, identity]
        runtime.wait_until = MixedNativeRuntime.wait_until

        with patch("tooling.acceptance.gates.chat.mixed_native_runtime.time.sleep"):
            result = runtime.restart_desktop_session(
                "desktop-bob", window_slot=0, window_count=1,
            )

        self.assertEqual(result["actorPtid"], identity.ptid)
        self.assertEqual(runtime._identity_with_device.call_count, 2)
        runtime._desktop_identity_action.assert_called_once_with(
            runtime.desktop_sessions["desktop-bob"], "identityState", {}, timeout=10,
        )
        self.assertTrue(
            runtime.desktop_binding.create_bound_session.call_args.args[1].restore_session
        )

    def test_desktop_restart_shares_identity_wait_deadline(self) -> None:
        runtime, _identity = self._desktop_restart_runtime()
        with patch(
            "tooling.acceptance.gates.chat.mixed_native_runtime.time.monotonic",
            side_effect=[100.0, 104.0],
        ):
            runtime.restart_desktop_session(
                "desktop-bob", window_slot=0, window_count=1, timeout_seconds=60,
            )
        self.assertEqual(runtime.wait_until.call_count, 2)
        self.assertEqual(runtime.wait_until.call_args_list[0].kwargs["timeout_seconds"], 60)
        self.assertEqual(runtime.wait_until.call_args_list[1].kwargs["timeout_seconds"], 56)

    def test_desktop_restart_still_rejects_device_identity_drift(self) -> None:
        runtime, identity = self._desktop_restart_runtime()
        runtime._identity_with_device.return_value = replace(
            identity, device_id="foreign-device-digest",
        )
        with self.assertRaisesRegex(GateError, "scope changed across restart"):
            runtime.restart_desktop_session(
                "desktop-bob", window_slot=0, window_count=1,
            )

    def test_mobile_start_waits_for_messaging_endpoint_activation(self) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.gate_id = "chat-mixed-native-lifecycle-e2e"
        runtime.mobile_binding = MagicMock()
        runtime.mobile_binding.create_bound_session.return_value.scope = {
            "activeStationPeerId": "peer-secondary"
        }
        runtime.mobile_binding.authenticate_fixture_actor.return_value = {
            "login": {"session": {"actorPtid": "ptid:bob"}}
        }
        runtime.mobile_clients = []
        runtime.call_action = MagicMock(
            side_effect=[
                {"requested": True, "scope": "webview"},
                {
                    "phase": "ACTIVE",
                    "activeActorPtid": "ptid:bob",
                    "activeStationPeerId": "peer-secondary",
                },
                None,
                None,
            ]
        )
        expected_identity = object()
        runtime._identity_with_device = MagicMock(
            side_effect=[RuntimeError("not active"), expected_identity]
        )

        result = runtime._start_mobile(
            "sim-ios",
            {
                "ptid": "ptid:bob",
                "homeStationPeerId": "peer-secondary",
            },
        )

        self.assertIs(result, expected_identity)
        self.assertEqual(runtime._identity_with_device.call_count, 2)
        self.assertEqual(runtime.mobile_clients, ["sim-ios"])
        self.assertEqual(
            runtime.call_action.call_args_list,
            [
                call("sim-ios", "lifecycle.restart", {}),
                call("sim-ios", "lifecycle.scope.read", {}),
                call("sim-ios", "messaging.reconcile", {}),
                call("sim-ios", "messaging.reconcile", {}),
            ],
        )

    def test_station_access_mobile_uses_session_scope_without_chat_reconcile(
        self,
    ) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.gate_id = "station-access-auth-e2e"
        runtime.mobile_binding = MagicMock()
        runtime.mobile_binding.create_bound_session.return_value.scope = {
            "activeStationPeerId": "station-peer"
        }
        runtime.mobile_binding.create_bound_session.return_value.binding_proofs = {}
        runtime.mobile_binding.authenticate_fixture_actor.return_value = {
            "login": {"session": {"actorPtid": "ptid:bob"}}
        }
        runtime.mobile_clients = []
        runtime.access_evidence = {}
        runtime.call_action = MagicMock(
            side_effect=[
                {"requested": True, "scope": "webview"},
                {
                    "phase": "ACTIVE",
                    "activeActorPtid": "ptid:bob",
                    "activeStationPeerId": "station-peer",
                },
                {
                    "phase": "ACTIVE",
                    "runtimes": [],
                },
            ]
        )
        expected_identity = object()
        runtime._identity_with_device = MagicMock(return_value=expected_identity)

        result = runtime._start_mobile(
            "sim-ios",
            {
                "ptid": "ptid:bob",
                "homeStationPeerId": "station-peer",
            },
        )

        self.assertIs(result, expected_identity)
        runtime._identity_with_device.assert_called_once_with(
            "sim-ios",
            {
                "ptid": "ptid:bob",
                "homeStationPeerId": "station-peer",
            },
            runtime="tauri-ios-simulator",
        )
        self.assertEqual(
            runtime.call_action.call_args_list,
            [
                call("sim-ios", "lifecycle.restart", {}),
                call("sim-ios", "lifecycle.scope.read", {}),
                call(
                    "sim-ios",
                    "lifecycle.waitReady",
                    {"includeDiagnostics": True},
                    timeout=60.0,
                ),
            ],
        )

    def test_federation_boundary_uses_authenticated_mobile_runtime_without_restart(
        self,
    ) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.gate_id = "station-access-federation-boundary-e2e"
        runtime.mobile_binding = MagicMock()
        runtime.mobile_binding.create_bound_session.return_value.scope = {
            "activeStationPeerId": "station-peer"
        }
        runtime.mobile_binding.create_bound_session.return_value.binding_proofs = {}
        runtime.mobile_binding.authenticate_fixture_actor.return_value = {
            "login": {"session": {"actorPtid": "ptid:bob"}}
        }
        runtime.mobile_clients = []
        runtime.access_evidence = {}
        runtime.call_action = MagicMock(
            side_effect=[
                {
                    "phase": "ACTIVE",
                    "activeActorPtid": "ptid:bob",
                    "activeStationPeerId": "station-peer",
                },
                {
                    "phase": "ACTIVE",
                    "runtimes": [],
                },
            ]
        )
        expected_identity = object()
        runtime._identity_with_device = MagicMock(return_value=expected_identity)

        result = runtime._start_mobile(
            "sim-ios",
            {
                "ptid": "ptid:bob",
                "homeStationPeerId": "station-peer",
            },
        )

        self.assertIs(result, expected_identity)
        self.assertNotIn(
            call("sim-ios", "lifecycle.restart", {}),
            runtime.call_action.call_args_list,
        )

    def test_station_access_mobile_scope_preserves_logout_projections(
        self,
    ) -> None:
        device_identity_digest = hashlib.sha256(
            b"mobile-device"
        ).hexdigest()
        identity = MixedClientIdentity(
            client_id="sim-ios",
            actor="bob",
            runtime="tauri-ios-simulator",
            station_service_id="station",
            station_peer_id="station-peer",
            ptid="ptid:bob",
            account_ref="station-account:bob",
            federation_id="fed-1",
            device_id=device_identity_digest,
        )
        runtime = object.__new__(MixedNativeRuntime)
        runtime.gate_id = "station-access-scope-isolation-e2e"
        runtime.client_specs = {
            "sim-ios": {"runtime": "tauri-ios-simulator"},
        }
        runtime.identities = {"sim-ios": identity}
        runtime.call_action = MagicMock(
            return_value={
                "phase": "ACTIVE",
                "launchState": "station-selection",
                "generation": 4,
                "activeStationPeerId": "station-peer",
                "activeActorPtid": None,
                "runtimeStationPeerId": None,
                "deviceIdentityDigest": device_identity_digest,
                "social": {
                    "stationPeerId": None,
                    "actorPtid": None,
                    "sessionCount": 0,
                    "requestCount": 0,
                    "messageThreadCount": 0,
                },
                "group": {
                    "stationPeerId": None,
                    "actorPtid": None,
                    "groupCount": 0,
                    "messageThreadCount": 0,
                },
                "navigation": {
                    "primaryRouteId": "tab:chat",
                    "detailKeys": [],
                    "overlayRouteId": None,
                },
            }
        )

        result = runtime.scope_snapshot("sim-ios")

        self.assertEqual(result["social"]["sessionCount"], 0)
        self.assertEqual(result["group"]["groupCount"], 0)
        self.assertEqual(
            result["deviceIdentityDigest"],
            device_identity_digest,
        )
        self.assertEqual(result["navigation"]["detailKeys"], [])

    @patch(
        "tooling.acceptance.gates.chat.mixed_native_runtime."
        "MOBILE_WRITE_ADMISSION_STABLE_SECONDS",
        0,
    )
    def test_mobile_mutation_waits_for_write_admission_reconciliation(
        self,
    ) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.client_specs = {
            "sim-ios": {"runtime": "tauri-ios-simulator"},
        }
        runtime.mobile_clients = ["sim-ios"]
        runtime.mobile_binding = MagicMock()
        runtime.mobile_binding.call_action.side_effect = [
            {
                "isWriteBlocked": False,
                "writeAdmission": {
                    "open": False,
                    "reason": "session_refreshing",
                },
                "states": [],
            },
            {"reconciled": True},
            {
                "isWriteBlocked": False,
                "writeAdmission": {"open": True, "reason": None},
                "states": [
                    {
                        "kind": "event-overflow-reconcile",
                        "detail": {"staleDomains": ["social", "group"]},
                    }
                ],
            },
            {
                "isWriteBlocked": False,
                "writeAdmission": {"open": True, "reason": None},
                "states": [],
            },
            {"messageId": "message-1"},
        ]

        result = runtime.call_action(
            "sim-ios",
            "messaging.send",
            {"conversationId": "direct-1", "plaintext": "hello"},
            timeout=1,
        )

        self.assertEqual(result, {"messageId": "message-1"})
        self.assertEqual(
            runtime.mobile_binding.call_action.call_args_list,
            [
                call("sim-ios", "recovery.snapshot", {}),
                call("sim-ios", "social.reconcile", {}),
                call("sim-ios", "recovery.snapshot", {}),
                call("sim-ios", "recovery.snapshot", {}),
                call(
                    "sim-ios",
                    "messaging.send",
                    {"conversationId": "direct-1", "plaintext": "hello"},
                ),
            ],
        )

    @patch(
        "tooling.acceptance.gates.chat.mixed_native_runtime."
        "MOBILE_WRITE_ADMISSION_STABLE_SECONDS",
        0,
    )
    def test_mobile_mutation_retries_once_after_write_revocation_race(
        self,
    ) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.client_specs = {
            "sim-ios": {"runtime": "tauri-ios-simulator"},
        }
        runtime.mobile_clients = ["sim-ios"]
        runtime.mobile_binding = MagicMock()
        runtime.mobile_binding.call_action.side_effect = [
            {
                "isWriteBlocked": False,
                "writeAdmission": {"open": True, "reason": None},
                "states": [],
            },
            GateError(
                "Mobile Acceptance action 'messaging.interact' failed with "
                "mobile.recovery.writeRevocation.body"
            ),
            {
                "isWriteBlocked": True,
                "writeAdmission": {
                    "open": False,
                    "reason": "runtime_suspended",
                },
                "states": [],
            },
            {"reconciled": True},
            {
                "isWriteBlocked": False,
                "writeAdmission": {"open": True, "reason": None},
                "states": [],
            },
            {"interactionId": "reaction-1"},
        ]

        result = runtime.call_action(
            "sim-ios",
            "messaging.interact",
            {"conversationId": "group-1", "messageId": "message-1"},
            timeout=1,
        )

        self.assertEqual(result, {"interactionId": "reaction-1"})
        self.assertEqual(
            runtime.mobile_binding.call_action.call_args_list,
            [
                call("sim-ios", "recovery.snapshot", {}),
                call(
                    "sim-ios",
                    "messaging.interact",
                    {
                        "conversationId": "group-1",
                        "messageId": "message-1",
                    },
                ),
                call("sim-ios", "recovery.snapshot", {}),
                call("sim-ios", "social.reconcile", {}),
                call("sim-ios", "recovery.snapshot", {}),
                call(
                    "sim-ios",
                    "messaging.interact",
                    {
                        "conversationId": "group-1",
                        "messageId": "message-1",
                    },
                ),
            ],
        )

    def test_mobile_mutation_does_not_retry_unrelated_failure(self) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.client_specs = {
            "sim-ios": {"runtime": "tauri-ios-simulator"},
        }
        runtime.mobile_clients = ["sim-ios"]
        runtime.mobile_binding = MagicMock()
        runtime.mobile_binding.call_action.side_effect = [
            {
                "isWriteBlocked": False,
                "writeAdmission": {"open": True, "reason": None},
                "states": [],
            },
            GateError("Mobile Acceptance action failed with another error"),
        ]

        with self.assertRaisesRegex(GateError, "another error"):
            runtime.call_action(
                "sim-ios",
                "messaging.send",
                {"conversationId": "direct-1", "plaintext": "hello"},
                timeout=1,
            )

        self.assertEqual(
            runtime.mobile_binding.call_action.call_args_list,
            [
                call("sim-ios", "recovery.snapshot", {}),
                call(
                    "sim-ios",
                    "messaging.send",
                    {"conversationId": "direct-1", "plaintext": "hello"},
                ),
            ],
        )

    def test_mobile_reconnect_suspends_and_resumes_existing_runtime(self) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.client_specs = {
            "sim-ios": {"runtime": "tauri-ios-simulator"},
        }
        runtime.identities = {
            "sim-ios": MixedClientIdentity(
                client_id="sim-ios",
                actor="bob",
                runtime="tauri-ios-simulator",
                station_service_id="station-secondary",
                station_peer_id="peer-secondary",
                ptid="ptid:bob",
                account_ref="station-account:bob",
                federation_id="fed-1",
                device_id="bob-mobile-device",
            ),
        }
        runtime.call_action = MagicMock(
            side_effect=[
                None,
                None,
                {
                    "phase": "ACTIVE",
                    "activeActorPtid": "ptid:bob",
                    "activeStationPeerId": "peer-secondary",
                },
            ]
        )
        runtime.wait_until = MagicMock(
            side_effect=lambda predicate, _description, **_kwargs: predicate()
        )

        runtime.reconnect_client("sim-ios", timeout_seconds=12.0)

        self.assertEqual(
            runtime.call_action.call_args_list,
            [
                call("sim-ios", "lifecycle.suspend", {}),
                call("sim-ios", "lifecycle.resume", {}),
                call("sim-ios", "lifecycle.scope.read", {}),
            ],
        )
        runtime.wait_until.assert_called_once_with(
            ANY,
            "sim-ios authenticated after reconnect",
            timeout_seconds=12.0,
        )

    def test_cleanup_closes_mobile_ephemeral_binding_after_client_error(
        self,
    ) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.mobile_clients = ["sim-ios"]
        runtime.mobile_binding = MagicMock()
        runtime.call_action = MagicMock(
            side_effect=RuntimeError("client cleanup failed")
        )
        runtime.desktop_sessions = {}
        runtime.desktop_instances = []
        runtime.desktop_lifecycles = MagicMock()
        runtime.desktop_binding = MagicMock()
        runtime.desktop_binding.finalize_cleanup.return_value = {
            "portsReleased": True,
            "processesReleased": True,
            "storageReleased": True,
            "logsReleased": True,
            "cleanupErrors": [],
        }
        runtime.client_specs = {}

        result = runtime.cleanup()

        runtime.mobile_binding.close.assert_called_once_with()
        self.assertTrue(result["mobileSessionsReleased"])
        self.assertEqual(
            result["cleanupErrors"],
            [
                {
                    "resource": "mobile-session:sim-ios",
                    "error": "client cleanup failed",
                }
            ],
        )

    def test_cleanup_retires_live_disposable_desktop_before_release(self):
        from tooling.acceptance.gates.chat.native_support import NativeClientLifecycleLedger

        for revoked, invalid in (
            (False, None), (True, None), (False, "revoked"),
            (False, "actorPtid"), (False, "deviceId"), (False, "missingDeviceId"),
        ):
            failed = invalid is not None
            with self.subTest(revoked=revoked, invalid=invalid):
                runtime = self.search_runtime()
                session = MagicMock()
                runtime.desktop_sessions = {"desktop-author": session}
                runtime.desktop_instances = [session]
                runtime.identities["desktop-author"] = MixedClientIdentity(
                    client_id="desktop-author", actor="eve", runtime="native-tauri",
                    station_service_id="station", station_peer_id="station-peer",
                    ptid="ptid:eve", account_ref="station-account:eve",
                    federation_id="fed-1",
                    device_id=runtime._identity_digest("desktop-device"),
                )
                runtime.desktop_lifecycles = NativeClientLifecycleLedger()
                runtime.desktop_lifecycles.register(session, "ptid:eve")
                runtime.desktop_lifecycles.mark_live(session)
                runtime.desktop_lifecycles.mark_authenticated(session)
                if revoked:
                    runtime.desktop_lifecycles.mark_device_revoked(session)
                events = []
                result = {
                    "revoked": True, "actorPtid": "ptid:eve", "deviceId": "desktop-device",
                }
                if invalid == "revoked":
                    result["revoked"] = False
                elif invalid == "actorPtid":
                    result["actorPtid"] = "ptid:foreign"
                elif invalid == "deviceId":
                    result["deviceId"] = "foreign-device"
                elif invalid == "missingDeviceId":
                    del result["deviceId"]

                def revoke(client, action, payload, *, timeout):
                    self.assertEqual(
                        (client, action, payload, timeout),
                        (session, "revokeCurrentDevice", {}, 45.0),
                    )
                    events.append("revoke")
                    return result
                runtime.desktop_lifecycles.release = MagicMock(
                    side_effect=lambda client: (events.append("release"), [])[1],
                )
                with patch(
                    "tooling.acceptance.gates.chat.mixed_native_runtime.async_harness",
                    side_effect=revoke,
                ):
                    cleanup = runtime.cleanup()
                self.assertEqual(events, ["release"] if revoked else ["revoke", "release"])
                self.assertEqual(len(cleanup["cleanupErrors"]), int(failed))
                self.assertEqual(
                    runtime.desktop_lifecycles._record(session).device_state,
                    "active" if failed else "revoked",
                )

    @patch(
        "tooling.acceptance.gates.chat.lifecycle_call_resolution.wait_until",
        side_effect=[
            {"state": "ringing_all_devices"},
            {
                "state": "rejected",
                "winningDeviceIdentityDigest": "mobile-device",
            },
            {"state": "handled_elsewhere"},
            {"state": "rejected"},
        ],
    )
    def test_reject_first_scenario_proves_the_competing_accept_conflict(
        self,
        _wait_until: MagicMock,
    ) -> None:
        gate = object.__new__(CallResolutionGate)
        gate.device_ids = {"sim-ios": "mobile-device"}
        gate.initiate_call = MagicMock(return_value={"callId": "call-1"})
        gate.read_call_state = MagicMock()
        gate.reject_call = MagicMock(return_value={"state": "rejected"})
        gate.accept_call = MagicMock(
            return_value={"state": "handled_elsewhere", "conflict": True}
        )
        gate.assert_condition = MagicMock()

        gate.prove_reject_before_accept(
            "desktop-alice",
            "ptid:bob",
            "sim-ios",
            "desktop-bob",
        )

        self.assertEqual(
            [item.args[0] for item in gate.assert_condition.call_args_list],
            ["reject_before_accept", "duplicate_accept_409"],
        )
        gate.accept_call.assert_called_once_with("desktop-bob", "call-1")

    @patch.object(MixedNativeRuntime, "_wait_for_peer_key_bundles")
    def test_desktop_direct_waits_for_peer_key_bundle(
        self,
        wait_for_bundle: MagicMock,
    ) -> None:
        runtime = object.__new__(MixedNativeRuntime)
        runtime.identities = {
            "desktop-alice": MixedClientIdentity(
                client_id="desktop-alice",
                actor="alice",
                runtime="desktop-macos-native",
                station_service_id="station-primary",
                station_peer_id="peer-primary",
                ptid="ptid:alice",
                account_ref="station-account:alice",
                federation_id="fed-1",
                device_id="alice-device",
            ),
            "desktop-bob": MixedClientIdentity(
                client_id="desktop-bob",
                actor="bob",
                runtime="desktop-macos-native",
                station_service_id="station-secondary",
                station_peer_id="peer-secondary",
                ptid="ptid:bob",
                account_ref="station-account:bob",
                federation_id="fed-1",
                device_id="bob-desktop-device",
            ),
            "sim-ios": MixedClientIdentity(
                client_id="sim-ios",
                actor="bob",
                runtime="tauri-ios-simulator",
                station_service_id="station-secondary",
                station_peer_id="peer-secondary",
                ptid="ptid:bob",
                account_ref="station-account:bob",
                federation_id="fed-1",
                device_id="bob-mobile-device",
            ),
        }
        desktop_session = object()
        runtime.desktop_sessions = {"desktop-alice": desktop_session}
        runtime.client_specs = {
            "desktop-alice": {"runtime": "native-tauri"},
            "desktop-bob": {"runtime": "native-tauri"},
            "sim-ios": {"runtime": "tauri-ios-simulator"},
        }
        runtime.call_action = MagicMock(
            return_value={"conversationId": "conversation-1"}
        )
        runtime.wait_for_conversation = MagicMock()

        conversation_id = runtime.create_direct(
            "desktop-alice",
            "sim-ios",
            federation_id="fed-1",
            timeout_seconds=12.0,
        )

        self.assertEqual(conversation_id, "conversation-1")
        wait_for_bundle.assert_called_once_with(
            desktop_session,
            "ptid:bob",
            "peer-secondary",
            (
                "bob-desktop-device",
                "bob-mobile-device",
            ),
            timeout=12.0,
        )

    def test_mixed_peer_readiness_waits_for_every_expected_device(
        self,
    ) -> None:
        first_device = "bob-desktop-device"
        second_device = "bob-mobile-device"
        expected_devices = tuple(
            sorted(
                hashlib.sha256(device.encode("utf-8")).hexdigest()
                for device in (first_device, second_device)
            )
        )
        runtime = object.__new__(MixedNativeRuntime)
        with patch(
            "tooling.acceptance.gates.chat.mixed_native_runtime.async_harness",
            side_effect=(
                {
                    "peerPtid": "ptid:bob",
                    "bundleCount": 1,
                    "deviceIds": [first_device],
                },
                {
                    "peerPtid": "ptid:bob",
                    "bundleCount": 2,
                    "deviceIds": [first_device, second_device],
                },
            ),
        ) as harness, patch(
            "tooling.acceptance.gates.chat.mixed_native_runtime.time.sleep",
        ):
            result = runtime._wait_for_peer_key_bundles(
                object(),  # type: ignore[arg-type]
                "ptid:bob",
                "peer-secondary",
                expected_devices,
                timeout=1,
            )

        self.assertEqual(result["bundleCount"], 2)
        self.assertEqual(harness.call_count, 2)


if __name__ == "__main__":
    unittest.main()
