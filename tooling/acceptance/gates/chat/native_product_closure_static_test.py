from __future__ import annotations

import ast
import base64
import binascii
import hashlib
import json
import os
import re
import struct
import subprocess
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest.mock import Mock, patch

from selenium.webdriver.common.by import By

from tooling.acceptance.core import EvidenceStore, GateError, source_identity
from tooling.acceptance.core.evidence import new_report
from tooling.acceptance.drivers.native.base import (
    NativeControlSnapshot,
    NativeInputMode,
)
from tooling.acceptance.drivers.native.macos import MacOSNativeDesktopAdapter
from tooling.acceptance.drivers.native.runtime import (
    LocalMacOSRuntimeBinding, NativeDesktopRuntimeBinding,
)
from tooling.acceptance.drivers.tauri import TauriSession
from tooling.acceptance.gates.chat.native_support import NativeClientLifecycleLedger
from tooling.acceptance.gates.chat import native_support as recovery_observation
from tooling.acceptance.gates.chat.native_product_closure_runner import (
    NativeProductClosureGate,
    VALID_ATTACHMENT_IMAGE_BYTES,
    avatar_rendered_source_matches,
    file_sha256,
    native_input_event_cursor,
)


ROOT = Path(__file__).resolve().parents[4]
RUNNER = ROOT / "tooling/acceptance/gates/chat/native_product_closure_runner.py"
ENTRY = ROOT / "tooling/acceptance/gates/chat/native_product_closure_entry.py"
RUNTIME_BINDING = ROOT / "tooling/acceptance/drivers/native/runtime.py"
GATE_CATALOG = ROOT / "tooling/acceptance/gates.yaml"
MACOS_ADAPTER = ROOT / "tooling/acceptance/drivers/native/macos.py"
DESKTOP_MAIN = ROOT / "apps/desktop/src-tauri/src/main.rs"
DESKTOP_CARGO = ROOT / "apps/desktop/src-tauri/Cargo.toml"
DESKTOP_TAURI_CONFIG = ROOT / "apps/desktop/src-tauri/tauri.conf.json"
MESSAGE_ACTION_OVERLAY = (
    ROOT
    / "apps/desktop/src/components/chat/message/ChatMessageActionOverlay.tsx"
)
MESSAGE_TIMELINE = (
    ROOT
    / "apps/desktop/src/components/chat/message/ChatMessageTimeline.tsx"
)
MESSAGE_ROW = ROOT / "apps/desktop/src/components/chat/message/ChatMessageRow.tsx"
MESSAGE_CONTENT = (
    ROOT / "apps/desktop/src/components/chat/message/ChatMessageContent.tsx"
)
HOME_STATION_PROVISIONER = (
    ROOT / "tooling/acceptance/provisioners/home_station.py"
)
CHAT_DETAIL_PANEL = (
    ROOT / "apps/desktop/src/components/chat/ChatDetailPanel.tsx"
)
CHAT_COMPOSER = ROOT / "apps/desktop/src/components/chat/ChatComposer.tsx"
CHAT_MESSAGE_AREA = ROOT / "apps/desktop/src/components/chat/ChatMessageArea.tsx"
CHAT_SESSION_LIST = ROOT / "apps/desktop/src/components/chat/ChatSessionList.tsx"
CHAT_SEARCH_DROPDOWN = (
    ROOT / "apps/desktop/src/components/chat/ChatSearchDropdown.tsx"
)
CHAT_CSS = ROOT / "apps/desktop/src/ui/chat.css"
CHAT_LEAF_CSS = ROOT / "packages/ui/composite/src/chat/chat-leaf.css"
NATIVE_FILE_PICKER = (
    ROOT / "tooling/acceptance/gates/chat/native_file_picker.py"
)
CREATE_GROUP_MODAL = (
    ROOT / "apps/desktop/src/components/chat/CreateGroupModal.tsx"
)
AVATAR_ASSETS = ROOT / "apps/desktop/src/services/avatarAssets.ts"
USE_AVATAR_ASSET = (
    ROOT / "apps/desktop/src/components/common/useAvatarAsset.ts"
)
GROUP_COMPOSITE_AVATAR = (
    ROOT / "apps/desktop/src/components/common/GroupCompositeAvatar.tsx"
)
CHAT_CONTACTS_PANEL = (
    ROOT / "apps/desktop/src/components/chat/ChatContactsPanel.tsx"
)
PUBLIC_PROFILE_CARD = (
    ROOT / "apps/desktop/src/components/profile/PublicProfileCard.tsx"
)
PROFILE_PRIMARY_ACTION = (
    ROOT / "apps/desktop/src/components/profile/ProfilePrimaryAction.tsx"
)
PROFILE_RELATIONSHIP = (
    ROOT / "apps/desktop/src/components/profile/profileRelationship.ts"
)
HTTP_GATEWAY = ROOT / "apps/desktop/src-tauri/src/interface/http_gateway/mod.rs"
PROFILE_APPLICATION = (
    ROOT / "apps/desktop/src-tauri/src/application/profile/mod.rs"
)
DESKTOP_API = ROOT / "apps/desktop/src/services/desktop_api.ts"
SOCIAL_PROFILE_PROJECTION = (
    ROOT / "apps/desktop/src/store/socialProfileProjection.ts"
)
SOCIAL_CHAT_STORE = ROOT / "apps/desktop/src/store/socialChat.ts"
MESSAGING_ENGINE = (
    ROOT / "apps/desktop/src-tauri/src/messaging/engine.rs"
)
MESSAGING_SCHEMA = (
    ROOT / "packages/messaging-core/src/store/schema.rs"
)
MESSAGING_COMMAND = (
    ROOT / "apps/desktop/src-tauri/src/interface/tauri_commands/messaging.rs"
)
CHAT_THREAD_PANEL = (
    ROOT / "apps/desktop/src/components/chat/ChatThreadPanel.tsx"
)
SEND_INTENT_UTIL = (
    ROOT / "apps/desktop/src/utils/messagingSendIntent.ts"
)
FRIENDSHIP_PROJECTION = (
    ROOT / "apps/desktop/src/store/friendshipProjection.ts"
)
MESSAGE_SENDER_CARD = (
    ROOT
    / "apps/desktop/src/components/chat/message/MessageSenderProfileCard.tsx"
)
BOTS_SETTINGS = (
    ROOT / "apps/desktop/src/components/settings/BotsSettings.tsx"
)
RECOVERY_GATE = (
    ROOT / "apps/desktop/src/components/chat/MessagingRecoveryGate.tsx"
)
SOCIAL_CHAT_PAGE = ROOT / "apps/desktop/src/pages/SocialChatPage.tsx"
MESSAGING_RECOVERY_STORE = (
    ROOT / "apps/desktop/src/store/messagingRecovery.ts"
)
RECOVERY_SERVICE = (
    ROOT / "apps/desktop/src/services/messaging-recovery-service.ts"
)
RECOVERY_COMMAND = (
    ROOT
    / "apps/desktop/src-tauri/src/interface/tauri_commands/messaging_recovery.rs"
)
CHAT_HARNESS = ROOT / "apps/desktop/src/acceptance/chat/harness.ts"


class NativeProductCleanupTests(unittest.TestCase):
    def test_terminal_cleanup_reuses_original_result_without_republishing(self) -> None:
        for success in (True, False):
            with self.subTest(success=success), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                store = EvidenceStore(root / "evidence", worktree=ROOT)
                with store.begin_run(
                    "chat-native-product-closure-e2e", source=source_identity(ROOT),
                ) as run:
                    with patch.dict(os.environ, run.subprocess_environment(dict(os.environ))):
                        gate = object.__new__(NativeProductClosureGate)
                        gate.report = new_report("chat-native-product-closure-e2e")
                        gate.fixture_root = root / "fixture"
                        gate.fixture_root.mkdir()
                        gate.runtime_instances = []
                        gate.runtime_launches = []
                        gate.native_activation_diagnostics = []
                        gate.client_specs = {}
                        gate.reaction_proxy = None
                        gate.reaction_transport_override = None
                        gate.runtime_binding = Mock(spec=NativeDesktopRuntimeBinding)
                        gate.runtime_binding.finalize_cleanup.return_value = {
                            "portsReleased": success, "processesReleased": True,
                            "storageReleased": True, "logsReleased": True,
                            "cleanupErrors": [],
                        }
                        if success:
                            result = gate.cleanup_clients()
                            self.assertIs(gate.cleanup_clients(), result)
                        else:
                            with self.assertRaises(GateError) as first:
                                gate.cleanup_clients()
                            with self.assertRaises(GateError) as second:
                                gate.cleanup_clients()
                            self.assertIs(second.exception, first.exception)
                        gate.runtime_binding.finalize_cleanup.assert_called_once()
                        self.assertEqual(len(gate.report.assertions), 4)
                        self.assertEqual(len(gate.report.evidence), 4)


class NativeAvatarRenderedSourceTest(unittest.TestCase):
    def setUp(self) -> None:
        self.presets = re.findall(
            r'^\s*avatar: "(data:image/svg\+xml;base64,[^"]+)"',
            (ROOT / "apps/station/app/conf/actor.yml").read_text(),
            re.M,
        )
        self.assertGreaterEqual(len(set(self.presets)), 2)
        self.remote = "https://cdn.example/avatar-a.png"
        self.cache_key = hashlib.sha256(self.remote.encode()).hexdigest()[:16]

    def test_committed_inline_avatar_preserves_exact_loaded_source(self) -> None:
        for source in self.presets:
            with self.subTest(source_hash=hashlib.sha256(source.encode()).hexdigest()):
                self.assertTrue(avatar_rendered_source_matches(source, source))

    def test_inline_avatar_cannot_render_another_actor(self) -> None:
        other = next(source for source in self.presets if source != self.presets[0])
        self.assertFalse(avatar_rendered_source_matches(self.presets[0], other))

    def test_invalid_inline_payload_is_not_an_identity(self) -> None:
        for source in ("data:image/svg+xml;base64,broken", "data:text/plain,avatar"):
            self.assertFalse(avatar_rendered_source_matches(source, source))

    def test_rounded_inline_fixture_is_not_a_bundled_square(self) -> None:
        svg = b'<svg><rect width="128" height="128" rx="64"/></svg>'
        source = "data:image/svg+xml;base64," + base64.b64encode(svg).decode()
        self.assertFalse(avatar_rendered_source_matches(source, source))

    def test_downloaded_avatar_uses_its_own_local_cache_file(self) -> None:
        for origin in ("asset://localhost", "http://asset.localhost", "https://asset.localhost"):
            self.assertTrue(avatar_rendered_source_matches(
                self.remote, f"{origin}/private/avatar-cache/{self.cache_key}.png",
            ))

    def test_downloaded_avatar_cannot_use_a_foreign_cache_file(self) -> None:
        self.assertFalse(avatar_rendered_source_matches(
            self.remote, "asset://localhost/private/avatar-cache/foreign.png",
        ))

    def test_matching_hash_in_remote_or_query_source_does_not_prove_cache(self) -> None:
        for rendered in (
            f"https://foreign.example/{self.cache_key}.png",
            f"asset://foreign/private/{self.cache_key}.png",
            f"asset://localhost/private/foreign.png?key={self.cache_key}",
        ):
            self.assertFalse(avatar_rendered_source_matches(self.remote, rendered))

    def test_missing_declared_or_rendered_source_cannot_pass(self) -> None:
        self.assertFalse(avatar_rendered_source_matches("", self.presets[0]))
        self.assertFalse(avatar_rendered_source_matches(self.presets[0], ""))


class SyntheticLinuxRuntimeBinding:
    cell_id = "desktop-linux-native"

    def __init__(self) -> None:
        self.runtime = {
            "artifactKind": "acceptance-runtime-cell-manifest",
            "cellId": self.cell_id,
            "gateId": "chat-native-product-closure-e2e",
            "runId": "cell-run-a",
            "state": "LEASED",
            "platform": {
                "os": "linux",
                "imageDigest": "c" * 64,
            },
            "transport": {
                "hostIdentitySha256": "d" * 64,
                "hostKeySha256": "e" * 64,
            },
            "source": {
                "commit": "commit-a",
                "workspaceDigest": "clean",
                "remoteSourceDigest": "b" * 64,
                "remoteCheckoutClean": True,
                "binarySha256": "a" * 64,
            },
        }
        self.binary = {
            "path": "runtime-cell:desktop-linux-native:cell-run-a:bin",
            "sha256": "a" * 64,
            "sourceCommit": "commit-a",
        }

    def runtime_identity(self) -> dict[str, object]:
        return self.runtime

    def binary_identity(self) -> dict[str, str]:
        return self.binary


class NativeProductClosureStaticTests(unittest.TestCase):
    def setUp(self) -> None:
        station_version = patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "read_station_version",
            return_value={"build_commit": "commit-a"},
        )
        station_version.start()
        self.addCleanup(station_version.stop)
        self.source = RUNNER.read_text(encoding="utf-8")
        self.native_file_picker = NATIVE_FILE_PICKER.read_text(
            encoding="utf-8"
        )
        self.entry = ENTRY.read_text(encoding="utf-8")
        self.runtime_binding = RUNTIME_BINDING.read_text(encoding="utf-8")
        self.gate_catalog = GATE_CATALOG.read_text(encoding="utf-8")
        self.macos_adapter = MACOS_ADAPTER.read_text(encoding="utf-8")
        self.desktop_main = DESKTOP_MAIN.read_text(encoding="utf-8")
        self.desktop_cargo = DESKTOP_CARGO.read_text(encoding="utf-8")
        self.desktop_tauri_config = json.loads(
            DESKTOP_TAURI_CONFIG.read_text(encoding="utf-8")
        )
        self.message_action_overlay = MESSAGE_ACTION_OVERLAY.read_text(
            encoding="utf-8"
        )
        self.message_timeline = MESSAGE_TIMELINE.read_text(encoding="utf-8")
        self.message_row = MESSAGE_ROW.read_text(encoding="utf-8")
        self.message_content = MESSAGE_CONTENT.read_text(encoding="utf-8")
        self.home_station_provisioner = HOME_STATION_PROVISIONER.read_text(
            encoding="utf-8"
        )
        self.chat_detail_panel = CHAT_DETAIL_PANEL.read_text(encoding="utf-8")
        self.chat_composer = CHAT_COMPOSER.read_text(encoding="utf-8")
        self.chat_message_area = CHAT_MESSAGE_AREA.read_text(encoding="utf-8")
        self.chat_session_list = CHAT_SESSION_LIST.read_text(encoding="utf-8")
        self.chat_search_dropdown = CHAT_SEARCH_DROPDOWN.read_text(
            encoding="utf-8"
        )
        self.create_group_modal = CREATE_GROUP_MODAL.read_text(encoding="utf-8")
        self.http_gateway = HTTP_GATEWAY.read_text(encoding="utf-8")
        self.tree = ast.parse(self.source)

    def test_client_specs_are_keyed_by_stable_client_id(self) -> None:
        self.assertIn('str(client.get("id")): client', self.source)
        self.assertNotIn('str(client.get("actor")): client', self.source)

    def test_entrypoint_injects_runtime_manifest_into_binding(self) -> None:
        resolution = self.entry.index("resolve_native_desktop_runtime(")
        injection = self.entry.index(
            "runtime_binding.set_runtime_manifest(manifest)"
        )
        construction = self.entry.index("super().__init__(")

        self.assertLess(resolution, injection)
        self.assertLess(injection, construction)

    def source_identity_gate(
        self,
        runtime_binding: SyntheticLinuxRuntimeBinding,
    ) -> NativeProductClosureGate:
        gate = object.__new__(NativeProductClosureGate)
        gate.manifest = {
            "source": {
                "commit": "commit-a",
                "workspaceDigest": "clean",
            },
            "services": {
                "station-four": {
                    "kind": "station",
                    "endpoint": "http://station-four",
                    "liveCommit": "commit-a",
                    "workspaceDigest": "clean",
                    "protocolDigest": "f" * 64,
                },
                "station-five": {
                    "kind": "station",
                    "endpoint": "http://station-five",
                    "liveCommit": "commit-a",
                    "workspaceDigest": "clean",
                    "protocolDigest": "f" * 64,
                },
            },
            "clients": [
                {
                    "id": actor,
                    "actor": actor,
                    "runtime": "native-tauri",
                    "required_service_roles": ["station"],
                    "service_bindings": {
                        "station": {
                            "service_id": service_id,
                            "required_kind": "station",
                        },
                    },
                }
                for actor, service_id in (
                    ("alice", "station-four"),
                    ("bob", "station-five"),
                )
            ],
        }
        gate.runtime_binding = runtime_binding
        gate.station_url = "http://station-four"
        gate.report = new_report(gate.gate_id)
        return gate

    def test_source_identity_binds_linux_cell_host_image_and_binary(self) -> None:
        binding = SyntheticLinuxRuntimeBinding()
        gate = self.source_identity_gate(binding)

        identity = gate.source_identity()

        self.assertEqual(identity["runtimeCell"], binding.runtime)
        self.assertEqual(identity["binary"], binding.binary)
        self.assertEqual(identity["stationLive"]["build_commit"], "commit-a")
        self.assertEqual(gate.report.runtime["runtimeCellRunId"], "cell-run-a")
        self.assertTrue(gate.report.assertions[-1].passed)

    def test_source_identity_rejects_incomplete_or_mismatched_runtime(self) -> None:
        mutations = {
            "missing cell run": lambda binding: binding.runtime.update(
                {"runId": ""}
            ),
            "missing host identity": lambda binding: binding.runtime[
                "transport"
            ].update({"hostIdentitySha256": ""}),
            "missing image digest": lambda binding: binding.runtime[
                "platform"
            ].update({"imageDigest": ""}),
            "dirty remote checkout": lambda binding: binding.runtime[
                "source"
            ].update({"remoteCheckoutClean": False}),
            "missing remote digest": lambda binding: binding.runtime[
                "source"
            ].update({"remoteSourceDigest": ""}),
            "binary digest mismatch": lambda binding: binding.runtime[
                "source"
            ].update({"binarySha256": "9" * 64}),
        }
        for name, mutate in mutations.items():
            with self.subTest(name=name):
                binding = SyntheticLinuxRuntimeBinding()
                mutate(binding)
                gate = self.source_identity_gate(binding)
                with self.assertRaisesRegex(
                    GateError,
                    "source_build_runtime_identity",
                ):
                    gate.source_identity()

    def test_source_identity_rejects_malformed_station_protocol_digest(self) -> None:
        binding = SyntheticLinuxRuntimeBinding()
        gate = self.source_identity_gate(binding)
        gate.manifest["services"]["station-four"]["protocolDigest"] = (
            "not-a-digest"
        )

        with self.assertRaisesRegex(
            GateError,
            "source_build_runtime_identity",
        ):
            gate.source_identity()

    def test_native_click_reveal_leaves_visible_target_unchanged(self) -> None:
        element = object()

        class Driver:
            def execute_script(self, script: str, target: object):
                self.assert_target(target)
                if "rect.width * rect.height" in script:
                    return 1
                if "scrollIntoView" in script:
                    self.fail("visible target must not be scrolled")
                return True

            def assert_target(self, target: object) -> None:
                self_test.assertIs(target, element)

            def fail(self, message: str) -> None:
                self_test.fail(message)

        class Client:
            driver = Driver()

            def find_element(self, selector: str, timeout: float) -> object:
                self_test.fail(
                    f"visible target must not be rebound: {selector} {timeout}"
                )

        self_test = self
        gate = object.__new__(NativeProductClosureGate)
        actual = gate._reveal_native_click_target(
            Client(),
            element,
            selector="[data-action]",
        )
        self.assertIs(actual, element)

    def test_native_click_reveal_rebinds_selector_after_scroll(self) -> None:
        original = object()
        rebound = object()
        events: list[str] = []

        class Driver:
            def execute_script(self, script: str, target: object):
                if "rect.width * rect.height" in script:
                    events.append("resolve")
                    return 1
                if "scrollIntoView" in script:
                    self_test.assertIs(target, original)
                    events.append("scroll")
                    return None
                events.append("visible")
                return target is rebound

        class Client:
            driver = Driver()

            def find_element(self, selector: str, timeout: float) -> object:
                self_test.assertEqual(selector, "[data-action]")
                self_test.assertEqual(timeout, 30)
                events.append("rebind")
                return rebound

        self_test = self
        gate = object.__new__(NativeProductClosureGate)
        actual = gate._reveal_native_click_target(
            Client(),
            original,
            selector="[data-action]",
        )
        self.assertIs(actual, rebound)
        self.assertEqual(
            events,
            [
                "resolve",
                "visible",
                "scroll",
                "rebind",
                "resolve",
                "visible",
            ],
        )

    def test_native_click_resolves_zero_geometry_wrapper(self) -> None:
        interactive_child = object()

        class Wrapper:
            def find_elements(self, by: str, selector: str) -> list[object]:
                self_test.assertEqual(by, By.CSS_SELECTOR)
                self_test.assertIn('[role="button"]', selector)
                return [interactive_child]

        wrapper = Wrapper()

        class Driver:
            def execute_script(self, script: str, target: object):
                if target is wrapper:
                    self_test.assertIn("rect.width * rect.height", script)
                    return 0
                self_test.assertIs(target, interactive_child)
                self_test.assertIn("style.visibility", script)
                return 16

        class Client:
            driver = Driver()

        self_test = self
        gate = object.__new__(NativeProductClosureGate)
        actual = gate._resolve_native_click_surface(Client(), wrapper)
        self.assertIs(actual, interactive_child)

    def test_native_click_resolves_interactive_zero_geometry_root_surface(
        self,
    ) -> None:
        surface = object()

        class Root:
            def find_elements(self, by: str, selector: str) -> list[object]:
                self_test.assertEqual(by, By.CSS_SELECTOR)
                return [] if selector != "*" else [surface]

        root = Root()

        class Driver:
            def execute_script(self, script: str, *targets: object):
                if len(targets) == 1 and targets[0] is root:
                    if ".matches(arguments[1])" in script:
                        self_test.fail("selector argument must be present")
                    return 0
                if len(targets) == 2 and targets[0] is root:
                    if targets[1] == (
                        'button, [role="button"], a[href], '
                        'input, select, textarea'
                    ):
                        return True
                    self_test.assertIs(targets[1], surface)
                    return 24
                self_test.fail(f"unexpected resolver call: {targets}")

        class Client:
            driver = Driver()

        self_test = self
        gate = object.__new__(NativeProductClosureGate)
        actual = gate._resolve_native_click_surface(Client(), root)
        self.assertIs(actual, surface)

    def test_runner_is_a_real_acceptance_gate(self) -> None:
        gate = next(
            node
            for node in self.tree.body
            if isinstance(node, ast.ClassDef)
            and node.name == "NativeProductClosureGate"
        )
        self.assertEqual(
            [base.id for base in gate.bases if isinstance(base, ast.Name)],
            ["AcceptanceGate"],
        )
        self.assertIn("load_runtime_manifest", self.source)
        self.assertIn("PT_ACCEPTANCE_RUNTIME_MANIFEST", self.source)
        self.assertIn("resolve_native_desktop_runtime", self.entry)
        self.assertIn("PT_ACCEPTANCE_RUNTIME_CELL", self.entry)
        self.assertIn("runtime_binding=runtime_binding", self.entry)

    def test_native_input_event_cursor_preserves_owned_event_order(self) -> None:
        events = [
            {"type": "mousemove", "owned": True},
            {"type": "mousedown", "owned": False},
            {"type": "mousedown", "owned": True},
            {"type": "mouseup", "owned": True},
            {"type": "click", "owned": True},
        ]

        down_cursor = native_input_event_cursor(events, "mousedown", 0)
        self.assertEqual(down_cursor, 3)
        up_cursor = native_input_event_cursor(events, "mouseup", down_cursor or 0)
        self.assertEqual(up_cursor, 4)
        self.assertEqual(
            native_input_event_cursor(events, "click", up_cursor or 0),
            5,
        )
        self.assertIsNone(native_input_event_cursor(events, "mousedown", 3))

    def test_file_sha256_hashes_attachment_evidence_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            attachment = Path(directory) / "attachment.bin"
            attachment.write_bytes(b"abc")

            self.assertEqual(
                file_sha256(attachment),
                "ba7816bf8f01cfea414140de5dae2223"
                "b00361a396177a9cb410ff61f20015ad",
            )

    def test_attachment_image_fixture_has_valid_png_chunks(self) -> None:
        self.assertEqual(
            VALID_ATTACHMENT_IMAGE_BYTES[:8],
            b"\x89PNG\r\n\x1a\n",
        )
        position = 8
        chunks: dict[bytes, bytes] = {}
        while position < len(VALID_ATTACHMENT_IMAGE_BYTES):
            length = struct.unpack(
                ">I",
                VALID_ATTACHMENT_IMAGE_BYTES[position:position + 4],
            )[0]
            chunk_type = VALID_ATTACHMENT_IMAGE_BYTES[position + 4:position + 8]
            chunk_data = VALID_ATTACHMENT_IMAGE_BYTES[
                position + 8:position + 8 + length
            ]
            chunk_crc = struct.unpack(
                ">I",
                VALID_ATTACHMENT_IMAGE_BYTES[
                    position + 8 + length:position + 12 + length
                ],
            )[0]
            self.assertEqual(
                chunk_crc,
                binascii.crc32(chunk_type + chunk_data) & 0xFFFFFFFF,
            )
            chunks[chunk_type] = chunk_data
            position += 12 + length

        self.assertEqual(position, len(VALID_ATTACHMENT_IMAGE_BYTES))
        self.assertEqual(zlib.decompress(chunks[b"IDAT"]), b"\x00\xff\x00\x00\xff")

    def test_runner_consumes_injected_runtime_without_local_fallback(self) -> None:
        self.assertIn(
            "runtime_binding: NativeDesktopRuntimeBinding",
            self.source,
        )
        self.assertIn(
            "self.runtime_binding.create_bound_session(",
            self.source,
        )
        self.assertIn(
            "self.native_adapter: NativeDesktopAdapter =",
            self.source,
        )
        for forbidden in (
            "LocalTauriLauncher",
            "find_app_binary",
            "create_native_desktop_adapter",
            "sys.platform",
        ):
            self.assertNotIn(forbidden, self.source)
        self.assertIn("LocalTauriLauncher", self.runtime_binding)
        self.assertIn("MacOSNativeDesktopAdapter", self.runtime_binding)
        self.assertIn(
            "LinuxNativeDesktopRuntimeBinding(",
            self.runtime_binding,
        )

    def test_runtime_cutover_preserves_product_contract(self) -> None:
        expected_assertions = {
            "native_dom_only",
            "source_build_runtime_identity",
            "visible_ui_has_no_i18n_keys",
            "conversation_search_open_exact",
            "transcript_exact",
            "thread_exact",
            "toolbar_geometry",
            "toolbar_keyboard_reachable",
            "reaction_picker_success",
            "reaction_authority_readback",
            "reaction_failure_recovery",
            "avatar_exact_loaded",
            "group_avatar_slots_exact",
            "station_attribution_exact",
            "settings_station_readback",
            "settings_restart_recovery",
            "background_upload_recovery",
            "background_rendered",
            "background_second_device_recovery",
            "conversation_local_clear",
            "offline_recovery_exact",
            "restart_exact",
            "attachment_failure_draft_retained",
            "attachment_images_loaded",
            "attachment_count_conservation",
            "attachment_byte_exact",
            "runtime_logs_clean",
            "cleanup_ports_released",
            "cleanup_processes_released",
            "cleanup_storage_released",
        }
        assignment = next(
            node
            for node in self.tree.body
            if isinstance(node, ast.Assign)
            and any(
                isinstance(target, ast.Name)
                and target.id == "REQUIRED_ASSERTIONS"
                for target in node.targets
            )
        )
        self.assertEqual(ast.literal_eval(assignment.value), expected_assertions)

        run_method = next(
            node
            for node in ast.walk(self.tree)
            if isinstance(node, ast.FunctionDef) and node.name == "run"
        )
        fixed_steps = sorted(
            (
                node.lineno,
                str(node.args[0].value),
            )
            for node in ast.walk(run_method)
            if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "step"
            and node.args
            and isinstance(node.args[0], ast.Constant)
        )
        self.assertEqual(
            [name for _, name in fixed_steps],
            [
                "conversation.search.ui",
                "group.create.ui",
                "transcript.thread.ui",
                "toolbar.geometry.ui",
                "reaction.ui",
                "identity.station.dom",
                "settings.background.ui",
                "attachment.failure.ui",
                "attachments.ui",
                "bob.offline.recovery.ui",
                "client.restart.ui",
                "conversation.local-clear.restart.ui",
                "alice.second-device.recovery.ui",
                "localization.visible",
            ],
        )
        self.assertIn('for actor in ("alice", "bob"):', self.source)

        gate = json.loads(self.gate_catalog)["gates"][
            "chat-native-product-closure-e2e"
        ]
        self.assertEqual(gate["timeout_seconds"], 3600)
        self.assertEqual(
            gate["requiredRuntimeCells"],
            [
                "desktop-macos-native",
                "desktop-linux-native",
                "desktop-windows-native",
            ],
        )

    def test_chat_gates_contain_no_platform_native_implementation(self) -> None:
        forbidden = (
            "AppKit",
            "Quartz",
            "CoreGraphics",
            "ApplicationServices",
            "CGEvent",
            "CGWindow",
            "AXUIElement",
            "NSRunningApplication",
            "osascript",
            "System Events",
            "pbcopy",
            "pbpaste",
        )
        gate_root = RUNNER.parent
        offenders = {
            str(path.relative_to(ROOT)): [
                marker
                for marker in forbidden
                if marker in path.read_text(encoding="utf-8")
            ]
            for path in gate_root.glob("*.py")
            if not path.name.endswith("_test.py")
        }
        self.assertEqual(
            {path: markers for path, markers in offenders.items() if markers},
            {},
        )

    def test_harness_methods_are_bounded_and_static(self) -> None:
        methods: list[str] = []
        for node in ast.walk(self.tree):
            if not isinstance(node, ast.Call):
                continue
            if not isinstance(node.func, ast.Name):
                continue
            if node.func.id != "call_async_harness":
                continue
            self.assertGreaterEqual(len(node.args), 2)
            self.assertIsInstance(node.args[1], ast.Constant)
            methods.append(str(node.args[1].value))
        self.assertEqual(
            sorted(methods),
            [
                "conversationMemberSettings",
                "engineConversations",
                "engineInteractionSnapshot",
                "engineMessages",
                "getRealtimeDevice",
                "loginWithPassword",
                "openAttachment",
            ],
        )
        self.assertIn(
            "self.launch_actor(\n"
            "            actor,\n"
            "            restore_session=True,\n"
            "            restored_from=predecessor,",
            self.source,
        )
        self.assertIn(
            "self.client_lifecycles.stop_preserving_session("
            "self.clients[actor])",
            self.source,
        )
        offline_start = self.source.index("    def prove_offline_recovery(")
        offline_end = self.source.index(
            "    def prove_restart(",
            offline_start,
        )
        offline_source = self.source[offline_start:offline_end]
        self.assertIn(
            'self.stop_actor_for_restart("bob")',
            offline_source,
        )
        self.assertIn(
            'self.restore_actor_after_restart("bob")',
            offline_source,
        )
        self.assertNotIn(
            'self.clients["bob"].stop()',
            offline_source,
        )
        launch_actor = next(
            node
            for node in ast.walk(self.tree)
            if isinstance(node, ast.FunctionDef)
            and node.name == "launch_actor"
        )
        launch_source = ast.get_source_segment(self.source, launch_actor) or ""
        self.assertNotIn("station.auth_logout()", launch_source)
        self.assertIn(
            "script_timeout=NATIVE_ACTOR_LOGIN_TIMEOUT_SECONDS",
            launch_source,
        )
        self.assertIn(
            "NATIVE_ACTOR_LOGIN_TIMEOUT_SECONDS = 60",
            self.source,
        )

    def test_launch_policy_preserves_restored_binding_and_device(self) -> None:
        for scenario in ("initial", "restored", "changed-device", "launch-failed"):
            with self.subTest(scenario=scenario):
                gate = object.__new__(NativeProductClosureGate)
                gate.report = new_report("chat-native-product-closure-e2e")
                gate.steps = []
                gate.observe_step = Mock(spec=gate.observe_step)
                gate.register_driver = Mock(spec=gate.register_driver)
                gate.client_specs = {"bob": {"renderer_port": 4317}}
                gate.actor_specs = {"bob": {
                    "ptid": "ptid:bob", "accountRef": "station-account:bob@p.t",
                }}
                gate.runtime_instances = []
                gate.runtime_launches = []
                gate.runtime_pids = set()
                gate.ptids = {}
                gate.device_ids = {"bob": "persisted-device"}
                gate.client_lifecycles = NativeClientLifecycleLedger()
                predecessor = Mock(spec=TauriSession)
                predecessor.profile = "bob-profile"
                gate.clients = {"bob": predecessor}
                gate.client_lifecycles.register(predecessor, "ptid:bob")
                gate.client_lifecycles.mark_authenticated(predecessor)
                gate.client_lifecycles.stop_preserving_session(predecessor)
                client = Mock(spec=TauriSession)
                client.port = 4445
                client.gateway_port = 4446
                client.profile = "bob-profile"
                client.storage_root = "/tmp/bob-owned-storage"
                client.process_id = 41
                client.log_path = None
                gate.runtime_binding = Mock(spec=NativeDesktopRuntimeBinding)
                gate.runtime_binding.cell_id = "desktop-macos-native"
                gate.runtime_binding.create_bound_session.return_value = client
                launch_error = GateError("owned launcher failed")
                if scenario == "launch-failed":
                    gate.runtime_binding.create_bound_session.side_effect = launch_error
                device = "foreign-device" if scenario == "changed-device" else "persisted-device"

                def harness(_client, method, _arguments, **_kwargs):
                    if method == "loginWithPassword":
                        return {"authenticated": True, "actorPtid": "ptid:bob"}
                    self.assertEqual(method, "getRealtimeDevice")
                    return {"actorPtid": "ptid:bob", "deviceId": device}

                with patch(
                    "tooling.acceptance.gates.chat.native_product_closure_runner."
                    "call_async_harness", side_effect=harness,
                ) as calls:
                    if scenario == "initial":
                        gate.launch_actor("bob")
                    elif scenario == "changed-device":
                        with self.assertRaisesRegex(GateError, "device identity changed"):
                            gate.restore_actor_after_restart("bob")
                    elif scenario == "launch-failed":
                        with self.assertRaises(GateError) as raised:
                            gate.restore_actor_after_restart("bob")
                        self.assertIs(raised.exception, launch_error)
                    else:
                        gate.restore_actor_after_restart("bob")
                    methods = [call.args[1] for call in calls.call_args_list]
                    self.assertEqual(
                        methods, ["loginWithPassword", "getRealtimeDevice"]
                        if scenario == "initial" else []
                        if scenario == "launch-failed" else ["getRealtimeDevice"],
                    )
                selected_actor, options = gate.runtime_binding.create_bound_session.call_args.args
                self.assertEqual(selected_actor, "bob")
                self.assertEqual((options.window_slot, options.window_count), (1, 3))
                self.assertEqual(options.restore_session, scenario != "initial")
                if scenario not in {"initial", "launch-failed"}:
                    predecessor_record, successor_record = gate.client_lifecycles.records
                    self.assertEqual(predecessor_record.successor_client_id, id(client))
                    self.assertEqual(successor_record.auth_state, "authenticated")
                if scenario == "restored":
                    self.assertEqual(gate.ptids["bob"], "ptid:bob")
                    self.assertEqual(gate.device_ids["bob"], "persisted-device")

    def test_claimed_actions_cannot_use_store_or_command_bypasses(self) -> None:
        for forbidden in (
            "__PT_ACCEPTANCE_STORE__",
            ".getState(",
            ".setState(",
            "gateway_command(",
            "execute_async_script(",
            "dispatchEvent(",
            "time.sleep(",
            "ActionChains",
            "ActionBuilder",
            "PointerInput",
            ".click()",
            "Command.UPLOAD_FILE",
            "LocalFileDetector",
            "UselessFileDetector",
        ):
            self.assertNotIn(forbidden, self.source)
        for platform_api in (
            "AppKit",
            "Quartz",
            "CoreGraphics",
            "ApplicationServices",
            "CGEvent",
            "CGWindow",
            "AXUIElement",
            "NSRunningApplication",
            "osascript",
            "System Events",
            "pbcopy",
            "pbpaste",
        ):
            self.assertNotIn(platform_api, self.source)
        self.assertIn("CGEventCreateMouseEvent", self.macos_adapter)
        self.assertIn("CGEventPost", self.macos_adapter)
        self.assertNotIn("CGEventPostToPid", self.macos_adapter)
        self.assertIn("document.hasFocus()", self.source)
        self.assertIn("window_slot", self.source)
        self.assertIn("window_count", self.source)
        self.assertNotIn("libc.usleep", self.source)
        self.assertIn("install_native_input_probe", self.source)
        self.assertIn("wait_native_input_event", self.source)
        self.assertIn('event.get("owned") is True', self.source)
        self.assertIn("NATIVE_INPUT_ACK_POLL_SECONDS", self.source)
        self.assertIn("poll_frequency=NATIVE_INPUT_ACK_POLL_SECONDS", self.source)
        self.assertIn("'mousemove'", self.source)
        self.assertIn('"mousedown"', self.source)
        self.assertIn('"mouseup"', self.source)
        self.assertIn('"click"', self.source)
        self.assertIn("CGEventSourceButtonState", self.macos_adapter)
        self.assertIn("window_stack_at_point", self.source)
        self.assertIn(
            '"actualFrontmostPid": frontmost_pid()',
            self.macos_adapter,
        )
        self.assertIn(
            'window, "AXMain", deadline=deadline, required=focus_state == "no-value"',
            self.macos_adapter,
        )
        # The single AXFocused window read was split into three fail-closed
        # focus guards. When AXFocusedUIElement reports no-value, each guard
        # must become required so a missing focus signal cannot pass as a
        # focused/frontmost window.
        self.assertIn(
            'application, "AXFocusedWindow", required=focus_state == "no-value",',
            self.macos_adapter,
        )
        self.assertIn(
            'application, "AXFrontmost", deadline=deadline, '
            'required=focus_state == "no-value"',
            self.macos_adapter,
        )
        self.assertIn(
            "application, window, deadline=deadline, "
            'required=focus_state == "no-value",',
            self.macos_adapter,
        )
        self.assertIn(
            "reads.window_is_focused(",
            self.macos_adapter,
        )
        click_start = self.source.index(
            "    def click_element(self, actor: str, element: Any) -> Any:"
        )
        click_end = self.source.index(
            "    def click(self, actor: str, selector: str",
            click_start,
        )
        click_source = self.source[click_start:click_end]
        self.assertIn("def _resolve_native_click_surface(", click_source)
        self.assertIn("if float(root_area or 0) > 0:", click_source)
        self.assertIn("element.find_elements(", click_source)
        self.assertIn("if len(interactive) == 1:", click_source)
        self.assertIn(
            '"return arguments[0].matches(arguments[1]);"',
            click_source,
        )
        self.assertIn("resolved = max(", click_source)
        self.assertNotIn("return element;", click_source)
        self.assertIn(
            "Native click target has no unique interactive surface",
            click_source,
        )
        self.assertIn("def _reveal_native_click_target(", click_source)
        self.assertIn("if not center_is_in_view():", click_source)
        self.assertIn("arguments[0].scrollIntoView({", click_source)
        self.assertIn("block: 'center'", click_source)
        self.assertIn("inline: 'nearest'", click_source)
        self.assertIn(
            "element = client.find_element(selector, 30)",
            click_source,
        )
        self.assertLess(
            click_source.index("arguments[0].scrollIntoView({"),
            click_source.index("target = client.driver.execute_script("),
        )
        self.assertIn("if focus_target:", click_source)
        self.assertLess(
            click_source.index(
                '"arguments[0].focus({ preventScroll: true });"'
            ),
            click_source.index("target = client.driver.execute_script("),
        )
        self.assertLess(
            click_source.index("target = client.driver.execute_script("),
            click_source.index("probe_id = self.install_native_input_probe("),
        )
        self.assertNotIn('"mousemove"', click_source)
        self.assertIn('"mousedown"', click_source)
        self.assertIn('"mouseup"', click_source)
        self.assertIn('"click"', click_source)
        self.assertNotIn("report_native_input_delivery", click_source)
        self.assertIn(
            "if mouse_down_posted:",
            click_source,
        )
        self.assertIn(
            "self.native_adapter.release_stuck_mouse_button(point)",
            click_source,
        )
        self.assertIn(
            "content_origin = native_origin or self.native_content_origin(client)",
            click_source,
        )
        self.assertLess(
            click_source.index(
                "content_origin = native_origin or self.native_content_origin(client)"
            ),
            click_source.index("current_target = client.driver.execute_script("),
        )
        self.assertLess(
            click_source.index("current_target = client.driver.execute_script("),
            click_source.index("probe_id = self.install_native_input_probe("),
        )
        self.assertLess(
            click_source.index("probe_id = self.install_native_input_probe("),
            click_source.index(
                "self.native_adapter.post_mouse_to_process(\n"
                "                process_id,\n"
                "                (\n"
                "                    MouseAction.MOVE,\n"
                "                    MouseAction.LEFT_DOWN,\n"
                "                    MouseAction.LEFT_UP,\n"
                "                ),"
            ),
        )
        self.assertEqual(
            click_source.count("self.native_adapter.post_mouse_to_process("),
            1,
        )
        self.assertNotIn(
            'report_native_input_delivery("before-click")',
            click_source,
        )
        selector_click_start = self.source.index(
            "    def click(self, actor: str, selector: str",
            click_end,
        )
        selector_click_end = self.source.index(
            "    def hover_message(",
            selector_click_start,
        )
        selector_click_source = self.source[selector_click_start:selector_click_end]
        self.assertLess(
            selector_click_source.index("self.focus_actor_window(actor)"),
            selector_click_source.index("client.find_element(selector, timeout)"),
        )
        self.assertIn(
            "return self._click_focused_element(\n"
            "            client,\n"
            "            element,\n"
            "            selector=selector,\n"
            "        )",
            selector_click_source,
        )
        self.assertIn("selector=selector,", click_source)
        self.assertIn(
            'float(current_target["x"]),',
            click_source,
        )
        self.assertIn('float(current_target["y"]),', click_source)
        self.assertIn("let deliveredPoint = null;", self.source)
        self.assertIn("const mutations = [];", self.source)
        self.assertIn("reactionStates: inspectReactionStates()", self.source)
        self.assertIn("probeSnapshot: probe?.snapshot?.() || null", self.source)
        self.assertIn(
            "const anchoredPoint = deliveredPoint || expectedPoint;",
            self.source,
        )
        self.assertIn(
            "Math.abs(event.clientY - anchoredPoint.y) <= 2",
            self.source,
        )
        self.assertNotIn("self.click_element(actor, element)", selector_click_source)
        self.assertNotIn("staging_point", self.source)
        self.assertIn(
            "CGEventCreateMouseEvent(\n                None,",
            self.macos_adapter,
        )
        self.assertIn(".send_keys(", self.source)

    def test_transient_native_actions_resolve_after_idempotent_focus(self) -> None:
        self.assertIn("def actor_window_owns_point() -> bool:", self.source)
        self.assertIn(
            "def capture_native_activation_diagnostic(",
            self.source,
        )
        self.assertIn(
            'set_attribute(front_window, "AXMain", true_value)',
            self.macos_adapter,
        )
        self.assertNotIn(
            'set_attribute(front_window, "AXFocused"',
            self.macos_adapter,
        )
        focus_start = self.source.index(
            "    def focus_actor_window(self, actor: str) -> TauriSession:"
        )
        focus_end = self.source.index(
            "    def click_element(self, actor: str, element: Any) -> Any:",
            focus_start,
        )
        focus_source = self.source[focus_start:focus_end]
        semantic_return_index = focus_source.index(
            "if self.input_mode is NativeInputMode.SEMANTIC_NON_INTRUSIVE:"
        )
        recovery_index = focus_source.index(
            "if self.native_adapter.mouse_button_down():"
        )
        cooperative_index = focus_source.index(
            "self.runtime_binding.request_cooperative_activation("
        )
        activation_index = focus_source.index(
            "self.native_adapter.activate_process(client.process_id)"
        )
        point_ownership_wait_index = focus_source.index(
            "lambda _: actor_window_owns_point()",
        )
        fallback_document_focus_index = focus_source.index(
            "lambda driver: bool(\n"
            '                    driver.execute_script("return document.hasFocus()")',
            activation_index,
        )
        focus_down_index = focus_source.index(
            "MouseAction.LEFT_DOWN,",
            fallback_document_focus_index,
        )
        focus_up_index = focus_source.index(
            "MouseAction.LEFT_UP,",
            focus_down_index,
        )
        click_document_focus_index = focus_source.index(
            'lambda driver: bool(driver.execute_script("return document.hasFocus()"))',
            focus_up_index,
        )
        self.assertIn(
            "NSRunningApplication.runningApplicationWithProcessIdentifier_",
            self.macos_adapter,
        )
        self.assertIn("NSApplicationActivateAllWindows", self.macos_adapter)
        self.assertIn(
            "NSApplicationActivateIgnoringOtherApps",
            self.macos_adapter,
        )
        self.assertIn(
            "def reveal_file_chooser_location_to_process(",
            self.macos_adapter,
        )
        self.assertIn(
            "owner.actual_frontmost_pid != process_id",
            self.macos_adapter,
        )
        self.assertIn(
            "self.reveal_file_chooser_location()",
            self.macos_adapter,
        )
        local_binding_start = self.runtime_binding.index(
            "class LocalMacOSRuntimeBinding("
        )
        self.assertIn(
            "class LocalMacOSRuntimeBinding(LocalDesktopRuntimeBinding):",
            self.runtime_binding,
        )
        yield_start = self.runtime_binding.index(
            "    def request_cooperative_activation(",
            local_binding_start,
        )
        # binary_identity was lifted onto LocalDesktopRuntimeBinding and the
        # macOS override no longer declares it, so the method body is bounded
        # by the next sibling method or the next top-level class instead.
        next_method = self.runtime_binding.find("\n    def ", yield_start + 1)
        next_class = self.runtime_binding.find("\nclass ", yield_start + 1)
        yield_end_candidates = [
            position
            for position in (next_method, next_class)
            if position != -1
        ]
        self.assertTrue(yield_end_candidates)
        yield_end = min(yield_end_candidates)
        yield_source = self.runtime_binding[yield_start:yield_end]
        # Identity provenance moved to the shared local base: the base class
        # owns binary_identity and the macOS binding inherits it.
        local_base_start = self.runtime_binding.index(
            "class LocalDesktopRuntimeBinding("
        )
        base_binary_identity = self.runtime_binding.index(
            "    def binary_identity(",
            local_base_start,
        )
        self.assertLess(local_base_start, base_binary_identity)
        self.assertLess(base_binary_identity, local_binding_start)
        self.assertIn('"acceptance_yield_activation"', yield_source)
        self.assertIn('"acceptance_request_activation"', yield_source)
        self.assertIn("if source is not None:", yield_source)
        self.assertNotIn("if source is None:\n            return False", yield_source)
        exclusive_guard = yield_source.index(
            "self.native_adapter.require_exclusive_input("
        )
        self.assertLess(
            exclusive_guard,
            yield_source.index("if source is not None:"),
        )
        self.assertLess(
            yield_source.index("if source is not None:"),
            yield_source.index('"acceptance_request_activation"'),
        )
        self.assertNotIn("call_async_harness", yield_source)
        self.assertIn(
            'source.invoke_app_result("acceptance_yield_activation"',
            yield_source,
        )
        self.assertIn(
            'target.invoke_app_result("acceptance_request_activation")',
            yield_source,
        )
        self.assertNotIn("acceptance_yield_activation", self.source)
        self.assertLess(semantic_return_index, recovery_index)
        self.assertLess(
            self.macos_adapter.index("application.activateWithOptions_(options)"),
            self.macos_adapter.index('tell application "System Events"'),
        )
        self.assertIn('perform_action(front_window, "AXRaise")', self.macos_adapter)
        self.assertIn(
            '"before-activation"',
            focus_source,
        )
        self.assertNotIn('"after-cooperative-request"', focus_source)
        self.assertIn(
            '"cooperative-timeout"',
            focus_source,
        )
        self.assertIn(
            '"before-fallback-activation"',
            focus_source,
        )
        self.assertNotIn('"after-fallback-activation"', focus_source)
        self.assertIn(
            '"point-ownership-timeout"',
            focus_source,
        )
        self.assertIn('"fallback-focus-timeout"', focus_source)
        self.assertIn(
            "except TimeoutException:",
            focus_source,
        )
        self.assertIn(
            '"Native cooperative activation timed out: "',
            focus_source,
        )
        self.assertLess(recovery_index, cooperative_index)
        self.assertLess(cooperative_index, activation_index)
        self.assertLess(recovery_index, activation_index)
        self.assertLess(point_ownership_wait_index, activation_index)
        self.assertLess(activation_index, fallback_document_focus_index)
        self.assertLess(fallback_document_focus_index, focus_down_index)
        self.assertLess(focus_down_index, focus_up_index)
        self.assertLess(focus_up_index, click_document_focus_index)
        self.assertIn(
            "self.native_adapter.window_stack_at_point(",
            focus_source,
        )
        self.assertIn(
            ".point_owned_by(client.process_id or 0)",
            focus_source,
        )
        self.assertNotIn(
            'ownership.get("actualFrontmostPid") == client.process_id',
            focus_source,
        )
        self.assertIn(
            "if focus_mouse_down:",
            focus_source,
        )
        self.assertNotIn("MouseAction.MOVE", focus_source)

    def test_native_activation_failure_emits_durable_predicate_evidence(
        self,
    ) -> None:
        self.assertIn(
            '"native-activation-diagnostics",',
            self.source,
        )
        self.assertIn(
            '"documentFocused": document_focused',
            self.source,
        )
        self.assertIn(
            '"expectedProcessId": client.process_id',
            self.source,
        )
        self.assertIn(
            '"pointOwned": window_stack.point_owned_by(',
            self.source,
        )
        self.assertIn(
            '"windowStack": window_stack.to_dict()',
            self.source,
        )
        self.assertIn(
            '"focusedControl": self.native_adapter.focused_control(',
            self.source,
        )
        self.assertIn(
            'self.write_json_evidence(\n'
            '            "native-activation-diagnostics",',
            self.source,
        )
        click_start = self.source.index(
            "    def click(self, actor: str, selector: str, timeout: float = 30)"
        )
        click_end = self.source.index(
            "    def hover_message(self, actor: str, message_id: str)",
            click_start,
        )
        click_source = self.source[click_start:click_end]
        self.assertLess(
            click_source.index("self.focus_actor_window(actor)"),
            click_source.index("client.find_element(selector, timeout)"),
        )

    def test_composer_clear_uses_native_keys_without_webdriver_key_literals(
        self,
    ) -> None:
        composer_start = self.source.index(
            "    def composer_send(self, actor: str, text: str = \"\") -> None:"
        )
        composer_end = self.source.index(
            "    def wait_message_text(",
            composer_start,
        )
        composer_source = self.source[composer_start:composer_end]
        self.assertIn(
            "if self.input_mode is NativeInputMode.SEMANTIC_NON_INTRUSIVE:",
            composer_source,
        )
        self.assertIn(
            "client.semantic_replace_text(composer, text)",
            composer_source,
        )
        self.assertIn(
            "self.native_adapter.post_key(\n"
            "                NativeKey.A,\n"
            "                modifiers=(NativeModifier.PRIMARY,),",
            composer_source,
        )
        self.assertIn(
            "NativeKey.DELETE,\n"
            "                private_source=True,",
            composer_source,
        )
        self.assertIn("self.native_adapter.post_key(", composer_source)
        self.assertIn("NativeKey.A,", composer_source)
        self.assertIn(
            "modifiers=(NativeModifier.PRIMARY,)",
            composer_source,
        )
        self.assertIn("NativeKey.DELETE,", composer_source)
        self.assertIn("private_source=True", composer_source)
        self.assertIn(
            'lambda _: (composer.get_attribute("value") or "") == ""',
            composer_source,
        )
        self.assertNotIn("Keys.COMMAND", composer_source)
        self.assertNotIn("Keys.BACKSPACE", composer_source)

    def test_transient_action_surface_owns_the_complete_pointer_press(self) -> None:
        pointer_down = self.message_action_overlay.index(
            "      onPointerDownCapture={() => {"
        )
        mouse_enter = self.message_action_overlay.index(
            "      onMouseEnter={() => {",
            pointer_down,
        )
        pointer_down_source = self.message_action_overlay[
            pointer_down:mouse_enter
        ]
        self.assertIn("pointerInsideRef.current = true;", pointer_down_source)
        self.assertIn("onHoverEnter();", pointer_down_source)
        self.assertIn("onMouseLeave={() => {", self.message_action_overlay)
        self.assertNotIn("onPointerEnter={() => {", self.message_action_overlay)
        self.assertNotIn("onPointerLeave={() => {", self.message_action_overlay)

    def test_message_action_click_stays_scoped_after_native_hover(self) -> None:
        action_start = self.source.index(
            "    def click_message_action("
        )
        action_end = self.source.index(
            "    def composer_send(",
            action_start,
        )
        action_source = self.source[action_start:action_end]

        self.assertIn(
            "client = self.focus_actor_window(actor)",
            action_source,
        )
        self.assertIn(
            "native_origin = (\n"
            "            None\n"
            "            if self.input_mode is "
            "NativeInputMode.SEMANTIC_NON_INTRUSIVE\n"
            "            else self.native_content_origin(client)",
            action_source,
        )
        self.assertIn(
            "toolbar = self.hover_message(actor, message_id)",
            action_source,
        )
        self.assertIn(
            "element = toolbar.find_element(",
            action_source,
        )
        self.assertIn(
            "selector = MESSAGE_ACTION_SELECTORS.get(action)",
            action_source,
        )
        self.assertIn(
            'raise GateError(f"unsupported message action: {action}")',
            action_source,
        )
        self.assertIn(
            "return self._click_focused_element(\n"
            "            client,\n"
            "            element,\n"
            "            native_origin=native_origin,\n"
            "            focus_target=False,\n"
            "        )",
            action_source,
        )
        self.assertNotIn("self.click(", action_source)
        self.assertLess(
            action_source.index("native_origin = ("),
            action_source.index("toolbar = self.hover_message(actor, message_id)"),
        )

        transcript_start = self.source.index(
            "    def prove_transcript_thread("
        )
        transcript_end = self.source.index(
            "    def overlay_geometry(",
            transcript_start,
        )
        transcript_source = self.source[transcript_start:transcript_end]
        self.assertIn(
            'self.click_message_action("alice", str(bob_root["id"]), "reply")',
            transcript_source,
        )
        self.assertIn(
            'for actor in ("alice", "bob"):',
            transcript_source,
        )
        self.assertIn(
            'actor, str(bob_root["id"]), "thread",',
            transcript_source,
        )
        self.assertNotIn(
            'self.click("alice", \'[data-message-action=',
            transcript_source,
        )

    def test_message_actions_are_owned_by_the_conversation_pane_overlay(self) -> None:
        self.assertIn("<ChatMessageActionOverlay", self.message_timeline)
        self.assertIn("onActionTargetChange={activateActions}", self.message_timeline)
        self.assertIn("data-message-action-overlay-host", self.chat_message_area)
        self.assertIn("ref={messageActionAnchorRef}", self.message_row)
        self.assertNotIn("function HoverActions(", self.message_row)
        self.assertNotIn("msg-hover-actions", self.message_row)

    def test_avatar_surfaces_attribute_owner_ptid_for_flicker_free_assets(self) -> None:
        # Regression: already-friend avatars flashed to a letter/Bot placeholder
        # whenever the ephemeral station-resource projection token rotated.
        # The shared avatar owner can only keep the same-actor last-good image
        # painted when every chat surface attributes the avatar to its PTID.
        group_composite = GROUP_COMPOSITE_AVATAR.read_text(encoding="utf-8")
        contacts_panel = CHAT_CONTACTS_PANEL.read_text(encoding="utf-8")
        # Both message-row avatar mounts (incoming + own bubble).
        self.assertEqual(2, self.message_row.count("<UserSquareAvatar"))
        self.assertEqual(2, self.message_row.count("actorPtid="))
        # Direct conversation row.
        self.assertIn("actorPtid={c.peerPtid || null}", self.chat_session_list)
        # Group composite slots (the four avatar tiles).
        self.assertIn("actorPtid={member.ptid || null}", group_composite)
        # The fixed Saved Messages self row.
        self.assertIn("data-chat-contact-self", contacts_panel)
        self.assertIn("actorPtid={myDid}", contacts_panel)

    def test_avatar_owner_keeps_last_good_while_a_rotated_identity_resolves(self) -> None:
        assets = AVATAR_ASSETS.read_text(encoding="utf-8")
        hook = USE_AVATAR_ASSET.read_text(encoding="utf-8")
        # The request path seeds same-actor last-good before starting a flight.
        self.assertIn("private seedLastGood(", assets)
        self.assertIn("this.seedLastGood(key, query)", assets)
        # Last-good seeding is owner-gated: unattributed identities never
        # inherit another actor's image.
        self.assertIn("if (!query.actorPtid) return null;", assets)
        # A late/unknown identity is unresolved (neutral placeholder), not an
        # authoritative ABSENT that paints initials before profile arrival.
        self.assertIn("phase: 'unresolved'", hook)
        self.assertNotIn("phase: 'absent', src: null, degraded: false, identity: ''", hook)

    def test_peer_profile_edge_exposes_stable_avatar_identity(self) -> None:
        # Regression: peer_profile_get projected the raw Station avatar into a
        # per-process station-resource token, and that rotating token became the
        # renderer's avatar identity/cache key. Every refetch forced a blank +
        # re-decode of already-cached friend avatars. The edge MUST expose the
        # canonical identity alongside the projected render URL.
        rust = PROFILE_APPLICATION.read_text(encoding="utf-8")
        self.assertIn('format!("{field}_identity")', rust)
        # Identity must be captured from the raw value BEFORE the projected
        # render field is written.
        self.assertLess(
            rust.index('format!("{field}_identity")'),
            rust.index("resources.project_reference(&identity, None)"),
        )
        # Both media fields are covered.
        self.assertIn('for field in ["avatar", "header"]', rust)

        api = DESKTOP_API.read_text(encoding="utf-8")
        self.assertIn("avatar_identity?: string;", api)
        self.assertIn("header_identity?: string;", api)

        projection = SOCIAL_PROFILE_PROJECTION.read_text(encoding="utf-8")
        self.assertIn("export function canonicalProfileAvatar(", projection)
        self.assertIn(
            "avatarUrl: canonicalProfileAvatar(stationProfile)",
            projection,
        )

        # The profile-landed prewarm must key the shared avatar owner on the
        # canonical identity, not on the projected `avatar` token.
        store = SOCIAL_CHAT_STORE.read_text(encoding="utf-8")
        self.assertIn("canonicalProfileAvatar(profile)", store)
        # The IM Direct conversation projection feeds conversation-list
        # avatars; it must likewise key peer avatars on canonical identity
        # (self avatars are already raw actor_get_my_profile values).
        self.assertIn(
            ": (profile ? canonicalProfileAvatar(profile) : '')) || ''",
            store,
        )

        # Every AccountProfile-backed avatar surface must consume the
        # canonical identity instead of the rotating projected `avatar`
        # token; bot avatars additionally attribute their owner PTID.
        friendship = FRIENDSHIP_PROJECTION.read_text(encoding="utf-8")
        self.assertIn("canonicalProfileAvatar(profile)", friendship)
        self.assertNotIn("avatarUrl: profile?.avatar?.trim()", friendship)

        contacts = CHAT_CONTACTS_PANEL.read_text(encoding="utf-8")
        self.assertIn("canonicalProfileAvatar(cachedProfile)", contacts)

        sender_card = MESSAGE_SENDER_CARD.read_text(encoding="utf-8")
        self.assertIn("canonicalProfileAvatar(rich)", sender_card)

        bots = BOTS_SETTINGS.read_text(encoding="utf-8")
        self.assertIn("canonicalProfileAvatar(profile)", bots)
        self.assertIn("actorPtid={bot.botPtid}", bots)

    def test_send_admission_is_idempotent_per_device_intent_mp_d33(self) -> None:
        """One user send action admits one message.

        Regression gate for the 2026-10-31 split-brain: a deferred draft and
        a post-admission wake failure were surfaced to the renderer as send
        failure, so the user-visible toast, composer-resident content and a
        manual resend produced duplicate messages even though the first send
        was durable. MP-D33 keys admission on (sender device, send intent).
        """
        schema = MESSAGING_SCHEMA.read_text(encoding="utf-8")
        assert "send_intent_id TEXT NOT NULL DEFAULT ''" in schema
        # ADR-3 merged table owns the MP-D33 admission uniqueness.
        assert "uidx_messaging_messages_send_intent" in schema
        assert "ON messaging_messages(sender_device_id, send_intent_id)" in schema
        # The admission ledger survives pending-row deletion on commit.
        assert "CREATE TABLE IF NOT EXISTS messaging_send_intents" in schema
        # Additive single-writer migration keeps frozen-baseline DBs usable.
        assert "ADDITIVE_COLUMN_MIGRATIONS" in schema
        assert "ADD COLUMN send_intent_id" in schema

        engine = MESSAGING_ENGINE.read_text(encoding="utf-8")
        assert "send_intent_id: &str" in engine
        assert "find_pending_message_admission" in engine
        # Duplicate admission must be resolved before any durable write.
        admission_index = engine.index("find_pending_message_admission")
        create_index = engine.index("create_message_draft")
        assert admission_index < create_index
        assert "find_send_intent_admission" in engine

        store_rs = (
            ROOT / "apps/desktop/src-tauri/src/messaging/store.rs"
        ).read_text(encoding="utf-8")
        assert "messaging_send_intents" in store_rs
        assert "INSERT OR IGNORE INTO messaging_send_intents" in store_rs
        # Ledger fallback survives pending-row deletion on commit.
        fallback_index = store_rs.index("FROM messaging_send_intents")
        assert fallback_index > store_rs.index("find_pending_message_admission")

        command = MESSAGING_COMMAND.read_text(encoding="utf-8")
        assert "pub send_intent_id: String" in command
        assert 'send_intent_id.trim().is_empty()' in command
        assert "messaging_send_intent_status" in command
        # Post-admission wake uncertainty must not fail the command.
        wake_index = command.index("post-admission wake failed")
        assert wake_index > command.index("admission")
        wake_block = command[wake_index - 260:wake_index + 180]
        assert "AppResult::fail" not in wake_block

        store = SOCIAL_CHAT_STORE.read_text(encoding="utf-8")
        assert "newSendIntentId()" in store
        assert "admitMessagingSendOutcome" in store
        assert "sendMessageWithAdmissionReconciliation" in store
        assert "sendIntentStatus" in store
        # The old draft-throws path must not return.
        assert "requireQueuedMessagingSendOutcome" not in store
        assert "not_queued" not in store

        service = (
            ROOT / "apps/desktop/src/services/im-service.ts"
        ).read_text(encoding="utf-8")
        assert "send_intent_id" in service
        assert "messaging_send_intent_status" in service

        for path in (CHAT_MESSAGE_AREA, CHAT_THREAD_PANEL):
            text = path.read_text(encoding="utf-8")
            assert "newSendIntentId()" in text, path.name

    def test_sender_verdict_facts_and_horizon_judgments_mp_d34(self) -> None:
        """Facts vs judgments never mix in the sender delivery verdict.

        MP-D34 surfaces attempt metadata and per-device x/N delivery facts
        from the local store, while 60s/24h horizons are projection-only
        judgments that never stop outbox retry and stay upgradable by later
        receipts.
        """
        schema = MESSAGING_SCHEMA.read_text(encoding="utf-8")
        # Per-device delivered projection and immutable required denominator.
        assert "CREATE TABLE IF NOT EXISTS messaging_message_delivery_devices" in schema
        assert "required_device_count INTEGER NOT NULL DEFAULT 0" in schema
        assert "ADD COLUMN required_device_count" in schema

        contracts = (
            ROOT / "packages/messaging-core/src/contracts/mod.rs"
        ).read_text(encoding="utf-8")
        assert "consumer_ptid: &'a str" in contracts
        assert "consumer_device_id: &'a str" in contracts
        assert "required_device_count: u32" in (
            ROOT / "packages/messaging-core/src/store/repository.rs"
        ).read_text(encoding="utf-8")

        receipt_processor = (
            ROOT / "packages/messaging-core/src/inbox/receipt.rs"
        ).read_text(encoding="utf-8")
        # The originator x/N denominator excludes the originator actor.
        assert "plan_required_recipient_count" in (
            ROOT / "packages/messaging-core/src/outbox/send.rs"
        ).read_text(encoding="utf-8")
        # The inbound receipt consumer identity feeds the durable projection.
        assert "consumer_ptid: &receipt.ptid" in receipt_processor
        assert "consumer_device_id: &receipt.device_id" in receipt_processor

        store_rs = (
            ROOT / "apps/desktop/src-tauri/src/messaging/store.rs"
        ).read_text(encoding="utf-8")
        assert "INSERT OR IGNORE INTO messaging_message_delivery_devices" in store_rs
        assert "load_message_delivery_facts" in store_rs
        # The verdict page exposes attempt metadata and both counts.
        command = MESSAGING_COMMAND.read_text(encoding="utf-8")
        assert '"delivered_device_count": message.delivered_device_count' in command
        assert '"required_device_count": message.required_device_count' in command
        assert '"next_attempt_at_unix_ms": message.next_attempt_at_unix_ms' in command

        verdict = (
            ROOT / "apps/desktop/src/messaging/deliveryVerdict.ts"
        ).read_text(encoding="utf-8")
        # Device-local constants and the layered verdict kinds.
        assert "SUBMIT_CONVERGENCE_HORIZON_MS = 60_000" in verdict
        assert "DELIVERY_HORIZON_MS = 24 * 60 * 60_000" in verdict
        assert "'submit_overdue'" in verdict
        assert "'undeliverable_suspected'" in verdict
        assert "'failed_terminal'" in verdict
        # Terminal/read facts always take precedence over horizon judgments.
        assert verdict.index("case 'failed'") < verdict.index("case 'accepted'")
        assert verdict.index("case 'read'") < verdict.index("case 'accepted'")

        meta = (
            ROOT / "apps/desktop/src/components/chat/message/DeliveryVerdictMeta.tsx"
        ).read_text(encoding="utf-8")
        # Unconfirmed is a non-failure judgment, retry keeps message identity.
        assert "'undeliverable_suspected'" in meta
        assert "data-message-delivery-state={verdict.kind}" in meta
        assert "data-message-retry={message.ulid}" in meta

        chat_row = (
            ROOT / "apps/desktop/src/components/chat/message/ChatMessageRow.tsx"
        ).read_text(encoding="utf-8")
        assert "<DeliveryVerdictMeta" in chat_row

        service = (
            ROOT / "apps/desktop/src/services/im-service.ts"
        ).read_text(encoding="utf-8")
        assert "delivered_device_count" in service
        assert "required_device_count" in service

        for locale in ("en", "zh-CN"):
            chat_json = (
                ROOT / f"packages/locales/{locale}/chat.json"
            ).read_text(encoding="utf-8")
            assert "stateSubmitOverdue" in chat_json, locale
            assert "stateUndeliverable" in chat_json, locale
            assert "stateDeliveredPartial" in chat_json, locale

    def test_identity_continuity_rejection_projects_an_explicit_recovery_gate(self) -> None:
        # Rust status must expose the typed readiness kind.
        command = RECOVERY_COMMAND.read_text(encoding="utf-8")
        self.assertIn('"readiness": readiness_kind', command)
        self.assertIn('RecoveryRequired { .. } => "recovery_required"', command)

        service = RECOVERY_SERVICE.read_text(encoding="utf-8")
        self.assertIn("export type MessagingProfileReadiness =", service)
        self.assertIn("| 'recovery_required'", service)
        self.assertIn("readiness: MessagingProfileReadiness;", service)

        # Initial readiness stays unknown until a confirmed read. A later
        # outage must preserve that confirmed readiness and backup state.
        store = MESSAGING_RECOVERY_STORE.read_text(encoding="utf-8")
        self.assertIn("readiness: 'unknown'", store)
        self.assertIn("readiness: status.readiness", store)
        refresh = store.split("async refresh()", 1)[1].split("createRevision(", 1)[0]
        failure = refresh.split("catch (error)", 1)[1]
        self.assertIn("statusError: message(error)", failure)
        for retained in ("readiness:", "statusKnown:", "identity:", "latest:",
                         "pending:", "exists:", "protectionReady:"):
            self.assertNotIn(retained, failure)

        # Accepted DLA-D06 retires the chat hard gate, not native continuity
        # validation or the fallback recovery capability.
        decisions = (
            ROOT / "docs/architecture/domains/identity/device-login-approval/decisions.md"
        ).read_text(encoding="utf-8")
        decision = decisions.split("## DLA-D06：", 1)[1].split("## DLA-D07：", 1)[0]
        self.assertIn("**Status**: accepted", decision)
        self.assertIn("删除 chat 路由上的 `MessagingRecoveryGate`", decision)
        self.assertFalse(RECOVERY_GATE.exists())
        page = SOCIAL_CHAT_PAGE.read_text(encoding="utf-8")
        self.assertNotIn("MessagingRecoveryGate", page)
        self.assertNotIn("data-chat-recovery-gate", page)
        settings = (
            ROOT / "apps/desktop/src/components/settings/RecoverySettings.tsx"
        ).read_text(encoding="utf-8")
        surface = (ROOT / 'packages/ui/composite/src/recovery/RecoverySurface.tsx').read_text()
        for control in ('data-recovery-restore-open', 'data-recovery-restore-input',
                        'data-recovery-restore-submit'):
            self.assertIn(control, surface)
        self.assertIn("await state.restoreLatest(phrase)", settings)
        self.assertIn("setRestored(true)", settings)
        self.assertIn("'recovery.restore.failure'", surface)
        self.assertIn("category: 'process', tone: 'danger'", surface)
        self.assertIn('feedback={feedbackChannel}', settings)

        # Native harness observes the typed readiness for Journey proof.
        harness = CHAT_HARNESS.read_text(encoding="utf-8")
        self.assertIn("async messagingReadiness()", harness)
        self.assertIn("readiness: recovery.readiness", harness)

    def test_profile_card_is_declarative_and_action_owner_drives_relationship(self) -> None:
        card = PUBLIC_PROFILE_CARD.read_text(encoding="utf-8")
        actions = PROFILE_PRIMARY_ACTION.read_text(encoding="utf-8")
        relationship = PROFILE_RELATIONSHIP.read_text(encoding="utf-8")
        # The card renders only its data bag + action slot; it must never read
        # stores or branch on self/friend/stranger.
        self.assertNotIn("useSocialChatStore", card)
        self.assertNotIn("useSessionStore", card)
        self.assertNotIn("classifyProfileRelationship", card)
        self.assertIn("actions?: ReactNode", card)
        # One declarative action per relationship state.
        for marker in (
            "data-chat-profile-manage",
            "data-chat-contact-message",
            "data-chat-profile-add-friend",
            "data-chat-profile-accept",
            "data-chat-profile-requested",
        ):
            self.assertIn(marker, actions)
        # Friendship truth covers self/friend/outgoing/incoming/stranger.
        for kind in ("'self'", "'friend'", "'requested'", "'incoming-request'", "'stranger'"):
            self.assertIn(kind, relationship)

    def test_saved_messages_self_direct_is_a_single_member_direct(self) -> None:
        contacts_panel = CHAT_CONTACTS_PANEL.read_text(encoding="utf-8")
        # Fixed entry opens through the canonical Direct create path.
        self.assertIn("onActivate={openSelfConversation}", contacts_panel)
        self.assertIn(
            "onStartChat(friendContactSelection(selfIdentity, friendConversations))",
            contacts_panel,
        )

    def test_acceptance_window_preserves_native_document_layering(self) -> None:
        self.assertIn('feature = "acceptance-webdriver"', self.desktop_main)
        self.assertIn("target_os = \"macos\"", self.desktop_main)
        self.assertIn("ns_window.setLevel(NSNormalWindowLevel)", self.desktop_main)
        self.assertNotIn("NSScreenSaverWindowLevel", self.desktop_main)
        panel_source = (
            ROOT / "apps/desktop/src-tauri/src/infrastructure/native_file_dialog.rs"
        ).read_text()
        self.assertNotIn("NSScreenSaverWindowLevel", panel_source)
        self.assertNotIn("raise_above_acceptance_window", panel_source)
        self.assertIn("panel.beginWithCompletionHandler(&handler)", panel_source)
        self.assertIn(
            "NSWindowCollectionBehavior::CanJoinAllSpaces",
            self.desktop_main,
        )
        self.assertIn(
            "NSWindowCollectionBehavior::FullScreenAuxiliary",
            self.desktop_main,
        )
        self.assertIn(
            "ns_window.setCollectionBehavior(collection_behavior)",
            self.desktop_main,
        )
        self.assertIn("DispatchQueue::main().exec_async", self.desktop_main)
        self.assertIn("configure_acceptance_window_level(window)?", self.desktop_main)
        self.assertIn("fn acceptance_yield_activation(", self.desktop_main)
        self.assertIn(
            "yieldActivationToApplication(&target)",
            self.desktop_main,
        )
        self.assertIn("fn acceptance_request_activation(", self.desktop_main)
        self.assertIn(
            "NSApplication::sharedApplication(main_thread)"
            ".activateIgnoringOtherApps(true)",
            self.desktop_main,
        )
        self.assertIn(
            '#[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]',
            self.desktop_main,
        )
        self.assertIn("dispatch2", self.desktop_cargo)
        self.assertIn("objc2-app-kit", self.desktop_cargo)
        self.assertIn('"NSApplication"', self.desktop_cargo)
        self.assertIn('"NSRunningApplication"', self.desktop_cargo)

    def test_authenticated_readbacks_use_the_owning_tauri_window(self) -> None:
        self.assertNotIn("gateway_read(", self.source)
        self.assertNotIn("urllib.request", self.source)
        for method in (
            "engineMessages",
            "engineConversations",
            "conversationMemberSettings",
            "openAttachment",
        ):
            with self.subTest(method=method):
                self.assertIn(f'"{method}"', self.source)
        self.assertIn('"actorPtid": self.ptids[actor]', self.source)
        self.assertIn(
            "self.runtime_binding.native_file_sha256(",
            self.source,
        )
        self.assertNotIn(
            "if not local_path.is_file():",
            self.source,
        )

    def test_required_native_actions_and_evidence_are_fail_closed(self) -> None:
        for required in (
            '[data-chat-create-group-submit]',
            '[data-chat-send]',
            '[data-message-action="reply"]',
            '[data-message-action="thread"]',
            '[data-message-action="reaction"]',
            '[data-chat-detail-toggle]',
            '[data-chat-conversation-action="mute"]',
            '[data-chat-conversation-action="pin"]',
            '[data-chat-background-upload]',
            '[data-chat-attachment-picker]',
            "toolbar_geometry",
            "transcript_exact",
            "thread_exact",
            "attachment_images_loaded",
            "attachment_count_conservation",
            "attachment_byte_exact",
            "cleanup_ports_released",
            "cleanup_processes_released",
            "cleanup_storage_released",
            "offline_recovery_exact",
            "restart_exact",
            "conversation_local_clear",
            "background_rendered",
            "background_second_device_recovery",
            "runtime_logs_clean",
            "native_runtime_source_identity",
            "save_screenshot",
            "save_dom",
            "conversation_snapshot",
            "background_resource_snapshot",
            "create_recovery_revision",
            "restore_recovery_revision",
            "runtime-launch-ledger",
            "runtime-log-audit",
        ):
            self.assertIn(required, self.source)

    def test_group_creation_waits_for_committed_selection_before_submit(self) -> None:
        start = self.source.index("    def open_group_through_ui(")
        end = self.source.index("    def transcript(", start)
        group_journey = self.source[start:end]

        contact_click = group_journey.index(
            'self.click(\n            "alice",\n            contact_selector,'
        )
        selected_wait = group_journey.index(
            '"Alice selected Bob for group creation"'
        )
        enabled_wait = group_journey.index(
            '"Alice enabled group creation submit"'
        )
        submit_click = group_journey.index(
            'self.click("alice", submit_selector)'
        )

        self.assertLess(contact_click, selected_wait)
        self.assertLess(selected_wait, enabled_wait)
        self.assertLess(enabled_wait, submit_click)
        self.assertIn(
            'contact.get_attribute("aria-pressed") == "true"',
            group_journey,
        )
        self.assertIn("submit.is_enabled()", group_journey)
        self.assertIn(
            'self.save_screenshot(client, "alice-group-create-failed")',
            group_journey,
        )
        self.assertIn(
            'self.save_dom(client, "alice-group-create-failed")',
            group_journey,
        )

    def test_second_device_and_local_clear_are_real_runtime_paths(self) -> None:
        self.assertIn(
            '"chat-native-product-closure-e2e": ("alice", "bob", "alice2")',
            self.home_station_provisioner,
        )
        self.assertIn('"alice2": "alice"', self.source)
        self.assertIn('data-chat-history-action="clear"', self.chat_detail_panel)
        self.assertNotIn('data-chat-history-action="restore"', self.chat_detail_panel)
        self.assertIn('"conversation_local_clear"', self.source)
        self.assertIn('"post-clear-', self.source)
        self.assertIn('"conversationMemberSettings"', self.source)
        self.assertNotIn("conversation_get_member_settings", self.source)
        self.assertIn("native_runtime_source_identity(", self.source)
        self.assertIn('RECOVERY_SELECTORS["restore_submit"]', self.source)
        self.assertNotIn("shutil.copy2", self.source)

    def test_confirmation_waits_for_the_visible_native_click_surface(self) -> None:
        confirmation = self.source.split(
            "    def click_confirmation(",
            maxsplit=1,
        )[1].split(
            "    def prove_local_conversation_clear(",
            maxsplit=1,
        )[0]

        self.assertIn("wait_until(", confirmation)
        self.assertIn('".ant-modal-confirm .ant-btn-primary"', confirmation)
        self.assertIn("timeout=30", confirmation)
        self.assertIn("self.click_element(actor, confirmation)", confirmation)
        self.assertNotIn("execute_script", confirmation)

    def test_recovery_completion_uses_fresh_committed_visible_state(self) -> None:
        create = self.source.split("    def create_recovery_revision(", 1)[1].split(
            "    def restore_recovery_revision(", 1,
        )[0]
        restore = self.source.split("    def restore_recovery_revision(", 1)[1].split(
            "    def prove_second_device(", 1,
        )[0]
        self.assertLess(create.index("assert_unsaved_recovery_backup("),
                        create.index('self.click(actor, RECOVERY_SELECTORS["saved"])'))
        self.assertLess(create.index('self.click(actor, RECOVERY_SELECTORS["saved"])'),
                        create.index('self.click(actor, RECOVERY_SELECTORS["backup"])'))
        self.assertLess(create.index('self.click(actor, RECOVERY_SELECTORS["backup"])'),
                        create.index("wait_for_committed_recovery_backup("))
        self.assertIn("wait_for_committed_recovery_backup(client, previous_revision)", create)
        self.assertIn("assert_recovery_saved(client)", create)
        self.assertIn("finally:", create)
        self.assertLess(create.index("finally:"),
                        create.index("assert_unsaved_recovery_backup("))
        self.assertLess(restore.index("assert_recovery_restore_open(client)"),
                        restore.index('self.click(actor, RECOVERY_SELECTORS["restore_submit"])'))
        self.assertLess(restore.index('self.click(actor, RECOVERY_SELECTORS["restore_submit"])'),
                        restore.index("wait_for_committed_recovery_restore(client)"))
        self.assertIn('RECOVERY_SELECTORS["restore_input"]', restore)
        self.assertNotIn("__PT_RECOVERY_FEEDBACK_PROBE__", self.source)
        self.assertNotIn("arm_recovery_feedback_probe", self.source)
        support = (ROOT / "tooling/acceptance/gates/chat/native_support.py").read_text()
        observed = support.split("def visible_recovery_state(", 1)[1].split(
            "def read_visible_recovery_phrase(", 1,
        )[0]
        self.assertIn("getClientRects().length", observed)
        self.assertIn('revision != previous_revision', observed)
        self.assertIn('state.get("protectionConfirmed") is True', observed)
        self.assertIn('state.get("pending") is False', observed)
        self.assertIn('state.get("restored") is True', observed)
        self.assertIn('state.get("restoreInputVisible") is False', observed)
        self.assertNotIn('[role="dialog"]', observed)
        self.assertNotIn('[role="alertdialog"]', observed)
        self.assertNotIn("textContent", observed)
        self.assertNotIn(".value", observed)

    def test_product_file_controls_share_the_visible_user_path(self) -> None:
        composer = (
            ROOT / "apps/desktop/src/components/chat/ChatComposer.tsx"
        ).read_text(encoding="utf-8")
        details = (
            ROOT / "apps/desktop/src/components/chat/ChatDetailPanel.tsx"
        ).read_text(encoding="utf-8")
        attachment_item = (
            ROOT / "apps/desktop/src/components/chat/AttachmentItem.tsx"
        ).read_text(encoding="utf-8")
        messaging = (
            ROOT
            / "apps/desktop/src-tauri/src/interface/tauri_commands/messaging.rs"
        ).read_text(encoding="utf-8")
        self.assertIn("data-chat-attachment-picker", composer)
        self.assertIn("imServiceV1.messaging.pickAttachmentSource()", composer)
        self.assertIn("appendPickedAttachment", composer)
        self.assertIn("data-chat-send-outcome-revision", composer)
        self.assertNotIn("data-chat-attachment-input", composer)
        self.assertIn("data-chat-background-upload", details)
        self.assertIn("api.pickImageFile()", details)
        self.assertIn("api.ossUploadLocalFile", details)
        self.assertNotIn("data-chat-background-input", details)
        self.assertNotIn("ossUploadAttachmentBytes", details)
        self.assertIn("messages: s.messages", details)
        self.assertIn("projectDesktopIMMessages(", details)
        self.assertNotIn("getIMMessages: s.getIMMessages", details)
        self.assertIn("fn allow_attachment_preview(", messaging)
        # The visible asset scope lives in the shared asset-preview module
        # introduced by the compact preview chrome refactor.
        asset_preview = (
            ROOT
            / "apps/desktop/src-tauri/src/interface/tauri_commands/asset_preview.rs"
        ).read_text(encoding="utf-8")
        self.assertIn(".asset_protocol_scope()", asset_preview)
        self.assertIn("fn allow_selected_file_preview(", asset_preview)
        self.assertEqual(
            messaging.count("allow_attachment_preview(&window,"),
            3,
        )
        file_commands = (
            ROOT / "apps/desktop/src-tauri/src/interface/tauri_commands/messaging_files.rs"
        ).read_text(encoding="utf-8")
        self.assertIn("pub async fn messaging_attachment_access", file_commands)
        self.assertIn(
            'register_uri_scheme_protocol("chat-file"',
            (ROOT / "apps/desktop/src-tauri/src/main.rs").read_text(encoding="utf-8"),
        )
        # After the compact preview chrome refactor the auditable grant
        # lives in the shared asset-preview module; messaging only delegates.
        preview_scope = messaging[
            messaging.index("fn allow_attachment_preview("):
            messaging.index(
                "#[tauri::command]\npub async fn messaging_pick_attachment_source",
            )
        ]
        self.assertIn(
            "super::asset_preview::allow_selected_file_preview(window, path)",
            preview_scope,
        )
        self.assertIn("allow messaging attachment preview", preview_scope)
        self.assertNotIn("tauri::async_runtime::spawn", preview_scope)
        self.assertNotIn("reqwest::Client", preview_scope)
        self.assertNotIn("127.0.0.1", preview_scope)
        self.assertNotIn("reqwest::blocking::Client", preview_scope)
        self.assertIn(".allow_file(path)", asset_preview)
        self.assertIn("previous_outcome_revision", self.source)
        self.assertIn("revision <= previous_outcome_revision", self.source)
        self.assertIn("data-messaging-attachment-open-state", attachment_item)
        self.assertIn("data-chat-detail-attachment-open-state", details)
        self.assertIn("attachment_images_loaded", self.source)
        self.assertIn("Native open", self.source)

    def test_attachment_content_uses_the_visible_plaintext_marker(self) -> None:
        self.assertIn("data-message-text={message.ulid}", self.message_content)
        self.assertIn(
            "content: row.querySelector('[data-message-text]')?.innerText || ''",
            self.source,
        )
        self.assertIn("data-message-content={message.ulid}", self.message_row)
        transcript_start = self.source.index("    def transcript(")
        transcript_end = self.source.index(
            "    def engine_messages(",
            transcript_start,
        )
        transcript_source = self.source[transcript_start:transcript_end]
        self.assertIn(
            "row.querySelector('[data-message-text]')",
            transcript_source,
        )
        self.assertNotIn(
            "row.querySelector('[data-message-content]')",
            transcript_source,
        )

    def test_product_files_use_real_native_chooser(self) -> None:
        self.assertIn("def choose_native_file(", self.source)
        self.assertIn("select_native_file(", self.source)
        self.assertIn("NativeDesktopAdapter", self.source)
        self.assertNotIn("create_native_desktop_adapter", self.source)
        self.assertIn(
            "runtime_binding.stage_native_file(",
            self.native_file_picker,
        )
        self.assertIn("AXUIElementCreateApplication", self.macos_adapter)
        native_ax = (ROOT / "tooling/acceptance/drivers/native/macos_ax.py").read_text(encoding="utf-8")
        self.assertIn("AXReadSession(", self.macos_adapter)
        self.assertIn("_MESSAGE_TIMEOUT_SECONDS = 0.5", native_ax)
        self.assertIn("ax.AXUIElementSetMessagingTimeout(system, _MESSAGE_TIMEOUT_SECONDS)", native_ax)
        self.assertIn("element, min(_MESSAGE_TIMEOUT_SECONDS, remaining)", native_ax)
        self.assertIn("self.read_deadline - time.monotonic()", native_ax)
        self.assertIn("CGEventCreateKeyboardEvent", self.macos_adapter)
        self.assertIn("CGEventKeyboardSetUnicodeString", self.macos_adapter)
        self.assertIn("_FILE_CHOOSER_SELECTION_PROBE", self.macos_adapter)
        self.assertIn('"AXSelectedChildren"', self.macos_adapter)
        self.assertIn('"AXFilename"', self.macos_adapter)
        self.assertIn('"AXPress"', self.macos_adapter)
        self.assertIn(
            'prefix="PeersTouchAcceptance-"',
            self.runtime_binding,
        )
        self.assertIn("shutil.copy2(resolved, target)", self.runtime_binding)
        self.assertIn('"AXFocusedUIElement"', self.macos_adapter)
        operator_probe = (ROOT / "tooling/acceptance/drivers/native/macos_operator_probe.py").read_text(encoding="utf-8")
        self.assertIn('return NativeControlSnapshot(**control_fields(value))', self.macos_adapter)
        self.assertIn('"AXTextField": "text-field"', operator_probe)
        self.assertIn('"windowCount"', self.macos_adapter)
        self.assertIn('"sheetCount"', self.macos_adapter)
        self.assertIn("timeout=2", self.macos_adapter)
        self.assertIn("def panel_open(", self.native_file_picker)
        self.assertIn(
            'control.kind in {"list", "text-field"}',
            self.native_file_picker,
        )
        self.assertIn(
            "control.kind != baseline.kind",
            self.native_file_picker,
        )
        self.assertIn("def native_app_ready(", self.native_file_picker)
        self.assertIn(
            "adapter.activate_and_focused_control(process_id)",
            self.native_file_picker,
        )
        self.assertIn("control.window_count >= 1", self.native_file_picker)
        self.assertIn("control.main_window", self.native_file_picker)
        self.assertIn("control.frontmost", self.native_file_picker)
        self.assertIn(
            'control.kind != "application-dialog"',
            self.native_file_picker,
        )
        self.assertIn(
            'return {"selected": True, "control": control}',
            self.native_file_picker,
        )
        self.assertIn("NativeKey.A", self.native_file_picker)
        self.assertIn(
            "adapter.select_file_chooser_path_to_process(",
            self.native_file_picker,
        )
        self.assertNotIn(
            "def location_field_cleared(",
            self.native_file_picker,
        )
        self.assertIn(
            "poll_frequency=POLL_SECONDS",
            self.native_file_picker,
        )
        self.assertIn(
            "original_clipboard = adapter.read_clipboard()",
            self.native_file_picker,
        )
        self.assertIn(
            "adapter.write_clipboard(original_clipboard)",
            self.native_file_picker,
        )
        self.assertIn(
            "control.value == str(selected_path)",
            self.native_file_picker,
        )
        self.assertIn(
            "adapter.reveal_file_chooser_location_to_process(",
            self.native_file_picker,
        )
        self.assertIn(
            "adapter.select_file_chooser_path_to_process(",
            self.native_file_picker,
        )
        self.assertIn(
            "Native file chooser reveal returned an invalid control",
            self.native_file_picker,
        )
        self.assertNotIn(
            "NativeKey.G,\n"
            "            modifiers=(NativeModifier.PRIMARY, NativeModifier.SHIFT),",
            self.native_file_picker,
        )
        self.assertIn("NativeKey.V", self.native_file_picker)
        self.assertIn("NativeKey.ENTER", self.native_file_picker)
        self.assertIn(
            '"control", process_id, timeout_seconds=2',
            self.macos_adapter,
        )

        self.assertIn(
            "def selection_or_browser_ready(",
            self.native_file_picker,
        )
        self.assertIn("baseline.window_count", self.native_file_picker)
        self.assertIn(
            'control.kind == "application-dialog"',
            self.native_file_picker,
        )
        selection_start = self.native_file_picker.index(
            "    def selection_or_browser_ready("
        )
        selection_end = self.native_file_picker.index(
            "    intermediate = WebDriverWait(",
            selection_start,
        )
        selection_source = self.native_file_picker[
            selection_start:selection_end
        ]
        self.assertIn("main_window_restored(control)", selection_source)
        self.assertIn("control.focused_window", selection_source)
        self.assertNotIn('control.kind == "unknown"', selection_source)
        self.assertIn(
            "core_graphics.CGEventSourceCreate(-1)",
            self.macos_adapter,
        )
        self.assertIn(
            'control.kind != "application-dialog"',
            self.native_file_picker,
        )
        self.assertIn("NATIVE_FILE_TRANSITION_TIMEOUT_SECONDS", self.source)
        self.assertIn("def restore_native_window(", self.native_file_picker)
        restored_start = self.native_file_picker.index(
            "    def restore_native_window("
        )
        restored_end = self.native_file_picker.index(
            "    selected_control =",
            restored_start,
        )
        restored_source = self.native_file_picker[
            restored_start:restored_end
        ]
        self.assertIn("control.main_window", restored_source)
        self.assertIn("control.frontmost", restored_source)
        self.assertIn("control.focused_window", restored_source)
        self.assertNotIn('control.kind != "unknown"', restored_source)
        self.assertNotIn(
            "report_native_file_snapshot",
            self.native_file_picker,
        )
        self.assertIn("self.focus_actor_window(actor)", self.source)
        self.assertIn('trigger_selector="[data-chat-background-upload]"', self.source)
        self.assertIn('trigger_selector="[data-chat-attachment-picker]"', self.source)
        for forbidden in (
            'find_element(\n            "[data-chat-background-input]",\n'
            "            10,\n        ).send_keys",
            "attachment_input.send_keys",
        ):
            self.assertNotIn(forbidden, self.source)

    def test_macos_file_chooser_selection_binds_exact_staged_path(self) -> None:
        adapter = MacOSNativeDesktopAdapter(
            NativeInputMode.SEMANTIC_NON_INTRUSIVE
        )
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            target = home / "PeersTouchAcceptance-test" / "bob" / "proof.txt"
            target.parent.mkdir(parents=True)
            target.write_bytes(b"chooser-proof")
            target = target.resolve()
            completed = subprocess.CompletedProcess(
                args=(),
                returncode=0,
                stdout=json.dumps(
                    {
                        "selected": True,
                        "path": str(target),
                        "control": {"windowCount": 1, "actualFrontmostPid": 41},
                    }
                ),
                stderr="",
            )
            with (
                patch.object(Path, "home", return_value=home),
                patch(
                    "tooling.acceptance.drivers.native.macos.subprocess.run",
                    return_value=completed,
                ) as run,
            ):
                result = adapter.select_file_chooser_path_to_process(
                    42,
                    str(target),
                )

        self.assertIsNotNone(result)
        self.assertEqual(result.kind, "file-selection")
        self.assertEqual(result.value, str(target))
        self.assertFalse(result.frontmost)
        self.assertEqual(result.actual_frontmost_pid, 41)
        command = run.call_args.args[0]
        self.assertEqual(command[-2:], (str(42), str(target)))
        self.assertNotIn("CGEventPostToPid", self.macos_adapter)

    def test_shared_chooser_has_one_selector_and_no_semantic_global_fallback(self) -> None:
        self.assertEqual(self.native_file_picker.count("def _click_native_selector("), 1)
        begin = self.native_file_picker.index("def _select_nonintrusive_file(")
        end = self.native_file_picker.index("def select_native_file(", begin)
        semantic = self.native_file_picker[begin:end]
        self.assertIn("client.semantic_click(", semantic)
        self.assertIn("adapter.select_file_chooser_path_to_process(", semantic)
        self.assertIn('"chooser-open", target_process_id=process_id, present=True', semantic)
        self.assertIn('"chooser-selected", target_process_id=process_id, present=False', semantic)
        for operation in ("activate_process", "request_cooperative_activation",
                          "post_key", "post_mouse", "clipboard", "window.focus"):
            self.assertNotIn(operation, semantic)

    def test_local_macos_file_staging_is_released(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary) / "home"
            home.mkdir()
            source = Path(temporary) / "voice.webm"
            source.write_bytes(b"voice-proof")
            with (
                patch.dict(
                    os.environ,
                    {"PT_ACCEPTANCE_NATIVE_DEV": "1"},
                ),
                patch.object(Path, "home", return_value=home),
            ):
                binding = LocalMacOSRuntimeBinding()
                try:
                    staged = binding.stage_native_file("bob", source)
                    staging_root = staged.parents[1]
                    self.assertEqual(staged.read_bytes(), source.read_bytes())
                    self.assertEqual(staged.parent.name, "bob")
                    self.assertEqual(staging_root.parent, home.resolve())
                finally:
                    cleanup = binding.finalize_cleanup((), {})

        self.assertFalse(staging_root.exists())
        self.assertTrue(cleanup["storageReleased"])
        self.assertEqual(cleanup["cleanupErrors"], [])

    def test_background_select_uses_visible_native_options(self) -> None:
        self.assertIn("def rendered_options(driver: Any)", self.source)
        self.assertIn('".ant-select-item-option"', self.source)
        self.assertIn("return options if len(options) >= 2 else None", self.source)
        self.assertIn("self.click_element(actor, options[1])", self.source)

    def test_background_modal_reuses_active_surface_without_sleep(self) -> None:
        self.assertIn("def open_background_modal(self, actor: str)", self.source)
        self.assertIn("if active_select is not None:", self.source)
        self.assertIn("document.elementFromPoint(", self.source)
        self.assertIn("document.elementsFromPoint(", self.source)
        self.assertIn(
            "action && (hit === action || action.contains(hit))",
            self.source,
        )
        self.assertIn(").until(background_action_ready)", self.source)
        self.assertIn("select.closest('[role=\"dialog\"]')", self.source)
        self.assertIn("style.pointerEvents !== 'none'", self.source)

    def test_transient_dialogs_stop_hit_testing_before_next_journey(self) -> None:
        method = next(
            node for node in ast.walk(self.tree)
            if isinstance(node, ast.FunctionDef)
            and node.name == "wait_for_dialogs_to_stop_intercepting"
        )
        script = next(
            node.value for node in ast.walk(method)
            if isinstance(node, ast.Constant) and isinstance(node.value, str)
            and "document." in node.value
        )
        scenarios = [
            {"name": "ready", "expected": True},
            {"name": "toast_outside_target", "toast": True, "expected": True},
            {"name": "target_child", "toast": True, "child": True, "expected": True},
            {"name": "modal_blocks_target", "blocked": True, "expected": False},
            {"name": "toast_blocks_target", "toast": True, "blocked": True, "expected": False},
            {"name": "missing", "missing": True, "expected": False},
            {"name": "detached", "connected": False, "expected": False},
            {"name": "disabled", "disabled": True, "expected": False},
            {"name": "display_none", "display": "none", "expected": False},
            {"name": "hidden", "visibility": "hidden", "expected": False},
            {"name": "no_pointer_events", "pointerEvents": "none", "expected": False},
            {"name": "zero_width", "width": 0, "expected": False},
            {"name": "zero_height", "height": 0, "expected": False},
            {"name": "no_hit", "noHit": True, "expected": False},
            {"name": "read_failure", "readError": True, "error": "DOM_READ_FAILED"},
        ]
        completed = subprocess.run(
            ["node", "-e", """
            const fs = require('node:fs');
            const {script, scenarios} = JSON.parse(fs.readFileSync(0, 'utf8'));
            const results = scenarios.map(scene => {
              const child = {};
              const target = {
                isConnected: scene.connected ?? true,
                disabled: scene.disabled ?? false,
                style: {
                  display: scene.display ?? 'block',
                  visibility: scene.visibility ?? 'visible',
                  pointerEvents: scene.pointerEvents ?? 'auto',
                },
                getBoundingClientRect: () => ({
                  left: 10, top: 20, width: scene.width ?? 40, height: scene.height ?? 30,
                }),
                contains: node => node === child,
              };
              const dialog = {
                style: {display:'block', visibility:'visible', pointerEvents:'auto'},
                getBoundingClientRect: () => ({width:360, height:44}),
              };
              global.getComputedStyle = node => node.style;
              global.document = {
                querySelector: selector => scene.missing ? null : target,
                querySelectorAll: () => scene.toast || scene.blocked ? [dialog] : [],
                elementFromPoint: () => scene.noHit ? null
                  : scene.blocked ? dialog : scene.child ? child : target,
              };
              if (scene.readError) {
                const fail = () => {throw new Error('DOM_READ_FAILED');};
                document.querySelector = fail;
                document.querySelectorAll = fail;
              }
              try {
                return {name:scene.name, result:new Function(script)('[data-next-control]')};
              } catch (error) {
                return {name:scene.name, error:error.message};
              }
            });
            process.stdout.write(JSON.stringify(results));
            """],
            input=json.dumps({"script": script, "scenarios": scenarios}),
            capture_output=True, text=True, timeout=5, check=True,
        )
        results = json.loads(completed.stdout)
        self.assertEqual(len(results), len(scenarios))
        for scene, result in zip(scenarios, results, strict=True):
            with self.subTest(scene=scene["name"]):
                self.assertEqual(result["name"], scene["name"])
                if "error" in scene:
                    self.assertEqual(result.get("error"), scene["error"])
                else:
                    self.assertEqual(result.get("result"), scene["expected"])

    def test_background_recovery_uses_the_visible_retry_action(self) -> None:
        start = self.source.index("    def prove_settings_background(")
        end = self.source.index("    def prove_attachment_failure(", start)
        settings_source = self.source[start:end]
        self.assertEqual(
            settings_source.count(
                'trigger_selector="[data-chat-background-upload]"'
            ),
            1,
        )
        self.assertIn(
            '"[data-chat-background-retry]"',
            settings_source,
        )
        self.assertIn(
            'self.click_element("alice", retry)',
            settings_source,
        )
        self.assertIn(
            "empty_image.write_bytes(valid_image.read_bytes())",
            settings_source,
        )
        refreshed = settings_source.index(
            'self.runtime_binding.stage_native_file("alice", empty_image)'
        )
        retried = settings_source.index('self.click_element("alice", retry)')
        self.assertLess(refreshed, retried)
        self.assertIn(
            'state.get("backgroundRetry") == "true"',
            settings_source,
        )
        self.assertIn(
            'state.get("backgroundRetry") == "false"',
            settings_source,
        )
        self.assertIn(
            "const observer = new MutationObserver(capture);",
            settings_source,
        )
        self.assertIn(
            "'data-chat-detail-action-pending'",
            settings_source,
        )
        self.assertIn(
            "def background_retry_pending()",
            settings_source,
        )
        self.assertIn(
            'item.get("pending") == "background-image"',
            settings_source,
        )
        self.assertIn('"retryTransitions": retry_transitions', settings_source)

    def test_group_creation_feedback_does_not_cover_composer_actions(self) -> None:
        create_group = (
            ROOT / "apps/desktop/src/components/chat/CreateGroupModal.tsx"
        ).read_text(encoding="utf-8")
        self.assertIn("notifySuccess(t('chat.social.createGroup.success'))", create_group)
        self.assertIn("notifyInfo(t('chat.social.createGroup.accepted'))", create_group)
        feedback = (ROOT / "apps/desktop/src/ui/feedback.ts").read_text()
        self.assertIn("feedbackChannel.notify({ message, tone: 'success' })", feedback)
        host = (ROOT / "packages/ui/web/src/feedback.tsx").read_text()
        self.assertIn('className="pt-toast-host"', host)
        feedback_css = (
            ROOT / "packages/ui/web/src/feedback.css"
        ).read_text(encoding="utf-8")
        host_rule = feedback_css.split(".pt-toast-host {", 1)[1].split("}", 1)[0]
        self.assertIn("position: fixed", host_rule)
        # Process-category toasts keep the default bottom anchor.
        self.assertIn("bottom: var(--pt-space-md)", host_rule)
        # The host layer must not capture pointer events; only the toast card
        # itself is interactive, so it cannot block composer hit testing.
        self.assertIn("pointer-events: none", host_rule)
        toast_rule = feedback_css.split(".pt-toast {", 1)[1].split("}", 1)[0]
        self.assertIn("pointer-events: auto", toast_rule)
        function_rule = feedback_css.split(
            '.pt-toast-host[data-category="function"] {', 1
        )[1].split("}", 1)[0]
        self.assertIn("top: var(--pt-space-md)", function_rule)
        self.assertIn("bottom: auto", function_rule)

    def test_bounded_thread_summary_preserves_reply_identity(self) -> None:
        message_row = (
            ROOT / "apps/desktop/src/components/chat/message/ChatMessageRow.tsx"
        ).read_text(encoding="utf-8")
        self.assertIn(
            "data-message-thread-reply-ids={threadReplyIds.join(',')}",
            message_row,
        )
        self.assertIn(
            "data-message-thread-summary={totalCount}",
            message_row,
        )
        self.assertIn("data-message-metadata-rail={message.ulid}", message_row)
        self.assertNotIn("data-thread-preview-message-id", message_row)
        self.assertNotIn("data-thread-preview-message-content", message_row)

    def test_top_level_transcript_excludes_rooted_thread_replies(self) -> None:
        self.assertIn(
            'expected_top_level_ids = [str(root["id"]), str(bob_root["id"])]',
            self.source,
        )
        self.assertIn('reply["id"] not in top_level_ids', self.source)
        self.assertIn("alice_transcript == bob_transcript", self.source)
        self.assertIn('expected in item["content"]', self.source)
        self.assertNotIn(
            'len(value := self.transcript("alice")) >= 3',
            self.source,
        )

    def test_toolbar_adjacent_rects_cross_webdriver_as_plain_objects(self) -> None:
        self.assertIn(
            ".map((item) => rect(item.querySelector('[data-message-content]')))",
            self.source,
        )
        self.assertNotIn(
            ".map((item) => item.querySelector('[data-message-content]')"
            "?.getBoundingClientRect())",
            self.source,
        )

    def test_reaction_route_switch_waits_for_worker_and_restores_pause(self) -> None:
        prefix = "tooling.acceptance.gates.chat.native_product_closure_runner."
        for replacement_fails in (False, True):
            with self.subTest(replacement_fails=replacement_fails):
                gate = object.__new__(NativeProductClosureGate)
                gate.steps = []
                gate.report = new_report(gate.gate_id)
                gate._step_observation_sequence = 0
                gate.manifest = {"source": {"commit": "test", "workspaceDigest": "clean"}}
                gate.ptids = {"alice": "actor"}
                client = Mock(spec=["invoke_app_result"])
                gate.clients = {"alice": client}
                gate.runtime_binding = Mock(spec=NativeDesktopRuntimeBinding)
                gate.prove_keyboard_reaction_picker = Mock(return_value="emoji")
                gate.reaction_visible = Mock(side_effect=[True, True, False, False])
                gate.click = Mock()
                events = []
                paused = False
                terminal = GateError(
                    "route replacement failed" if replacement_fails else "prepared checkpoint"
                )

                def lifecycle(command, arguments):
                    nonlocal paused
                    self.assertEqual(arguments, {"input": {"expected_actor_ptid": "actor"}})
                    if command == "messaging_acceptance_pause_lifecycle":
                        paused = True
                        events.append("paused")
                    else:
                        self.assertEqual(command, "messaging_acceptance_resume_lifecycle")
                        paused = False
                        events.append("resumed")
                    return {"paused": paused}

                def replace_route(*arguments):
                    self.assertTrue(paused, "route replacement interrupted an active worker")
                    events.append("route-replaced")
                    if replacement_fails:
                        raise terminal

                def poll(predicate, description, timeout=120, interval=0.25):
                    self.assertTrue(predicate())
                    if description == "alice.reaction-durable-before-loss":
                        self.assertEqual(timeout, 30)
                        self.assertEqual(interval, 0.25)
                        events.append("prepared")
                        raise terminal
                    return True

                client.invoke_app_result.side_effect = lifecycle
                gate.runtime_binding.apply_verified_direct_route_override.side_effect = replace_route
                snapshots = [
                    {"commandLedger": []},
                    {"commandLedger": [{"commandId": "command", "messageId": "message"}]},
                    {
                        "intent": {"commandSha256": "exact-bytes"},
                        "outbox": {
                            "commandSha256": "exact-bytes", "state": "pending", "attemptCount": 0,
                        },
                    },
                ]
                with patch(prefix + "DirectRouteFaultProxy", autospec=True) as proxy_type, patch(
                    prefix + "active_direct_route_multiaddr", return_value="route",
                ), patch(prefix + "call_async_harness", side_effect=snapshots), patch(
                    prefix + "wait_until", side_effect=poll,
                ), patch(prefix + "write_current_artifact"), self.assertRaises(GateError) as raised:
                    gate.prove_reaction("conversation", "message")
                self.assertIs(raised.exception, terminal)
                self.assertFalse(paused)
                self.assertEqual(
                    events,
                    ["paused", "route-replaced", "resumed"] if replacement_fails
                    else ["paused", "route-replaced", "prepared", "resumed"],
                )
                proxy_type.return_value.disarm.assert_called_once_with()
                proxy_type.return_value.arm.assert_not_called()
                gate.runtime_binding.apply_verified_direct_route_override.assert_called_once_with(
                    "alice", "station", gate.runtime_binding.create_transport_override.return_value,
                )
                self.assertEqual(gate.prove_keyboard_reaction_picker.call_count, 1 if replacement_fails else 2)

    def test_reaction_fault_preserves_signed_station_and_durable_command(self) -> None:
        self.assertIn("proxy.start()", self.source)
        self.assertIn(
            "self.runtime_binding.create_transport_override(",
            self.source,
        )
        self.assertIn(
            "self.runtime_binding.apply_verified_direct_route_override(",
            self.source,
        )
        self.assertIn(
            "self.runtime_binding.clear_verified_direct_route_override(",
            self.source,
        )
        self.assertNotIn("expose_orchestrator_endpoint(", self.source)
        self.assertNotIn("reaction_endpoint_url", self.source)
        self.assertNotIn(
            '"PEERS_STATION_URL"', self.source,
            "D-18: Station URL must not be injected by runners",
        )
        self.assertNotIn(
            'self.configure_station(self.clients["alice"], proxy.url)',
            self.source,
        )
        self.assertIn(
            "'[data-message-reaction-state=\"error\"]'",
            self.source,
        )
        self.assertIn("controlled_loss", self.source)
        self.assertIn("reaction_proxy_port", self.source)
        reaction_start = self.source.index("    def prove_reaction(")
        reaction_end = self.source.index("\n    def open_details(", reaction_start)
        reaction_source = self.source[reaction_start:reaction_end]
        self.assertLess(
            reaction_source.index("proxy.start()"),
            reaction_source.index(
                "self.runtime_binding.create_transport_override("
            ),
        )
        launch_start = self.source.index("    def launch_actor(")
        launch_end = self.source.index("\n    def ", launch_start + 8)
        launch_source = self.source[launch_start:launch_end]
        self.assertNotIn("transport_override(", launch_source)
        self.assertNotIn("DirectRouteFaultProxy", launch_source)
        for boundary in (
            "active_direct_route_multiaddr(", '"commandLedger"', "baseline_ids",
            "reaction_command", '"commandSha256"', '"attemptCount"',
            '"retry_wait"', '"submitted"', '"committed"', '"forwardedConnections"',
            '"failedCommand"', '"recoveredCommand"', 'engine["alice"] == engine["bob"]',
        ):
            self.assertIn(boundary, reaction_source)
        self.assertNotIn('"requestSha256"', reaction_source)
        self.assertNotIn('"forwardedPaths"', reaction_source)

    def test_runtime_endpoint_releases_before_local_proxy(self) -> None:
        cleanup_start = self.source.index("    def cleanup_clients(")
        cleanup_end = self.source.index(
            "    def run(",
            cleanup_start,
        )
        cleanup_source = self.source[cleanup_start:cleanup_end]

        self.assertLess(
            cleanup_source.index("self.runtime_binding.finalize_cleanup("),
            cleanup_source.index("self.reaction_proxy.stop()"),
        )

    def test_station_attribution_evidence_serializes_sets_as_lists(self) -> None:
        self.assertIn("station_sets_detail = [", self.source)
        self.assertIn('"engine": engine_authorities', self.source)
        self.assertIn('station_sets["alice"] == {expected_authority}', self.source)
        self.assertNotIn("json.dumps(station_sets)", self.source)

    def test_avatar_proof_waits_for_exact_loaded_surfaces(self) -> None:
        member_avatar_start = self.chat_detail_panel.index("function MemberAvatar(")
        member_avatar_end = self.chat_detail_panel.index(
            "function MemberPreviewCard(",
            member_avatar_start,
        )
        member_avatar = self.chat_detail_panel[
            member_avatar_start:member_avatar_end
        ]
        self.assertIn("<SquareAvatar", member_avatar)
        self.assertIn("remoteUrl={member.avatar}", member_avatar)
        self.assertNotIn("<img", member_avatar)
        self.assertIn("def loaded_snapshot()", self.source)
        self.assertIn('f"{actor} exact loaded avatar surfaces"', self.source)
        self.assertIn('"conversation-list"', self.source)
        self.assertIn('"timeline"', self.source)
        self.assertIn('"thread"', self.source)
        self.assertIn('"details"', self.source)
        self.assertIn("len(canonical) == 1", self.source)
        self.assertGreaterEqual(self.source.count("client_sources["), 3)
        self.assertIn("all(entry.get(\"loaded\") for entry in entries)", self.source)
        self.assertIn("expected_cache_key", self.source)
        self.assertIn('sources["current"]', self.source)
        self.assertIn('snapshot["groupSlots"]', self.source)
        self.assertIn('slot["ptid"] for slot in slot_sets["alice"]', self.source)
        self.assertIn('slot_identity["alice"] == slot_identity["bob"]', self.source)
        group_slots_start = self.source.index("const groupSlots = Array.from(")
        group_slots_end = self.source.index(
            "return { identities, stationNodes, groupSlots };",
            group_slots_start,
        )
        group_slots_source = self.source[group_slots_start:group_slots_end]
        self.assertIn("`${url.pathname}${url.search}`", group_slots_source)
        self.assertNotIn("new URL(src, document.baseURI).href", group_slots_source)
        self.assertNotIn(
            'if entry.get("surface") == "conversation-list"',
            self.source,
        )

    def test_attachment_image_assertion_rejects_an_empty_image_set(self) -> None:
        self.assertIn("imageCount: images.length", self.source)
        self.assertIn("imageLoaded: images.length > 0", self.source)
        self.assertIn('image_attachments[0]["imageCount"] > 0', self.source)

    def test_attachment_failure_proves_retry_retains_draft_without_message(
        self,
    ) -> None:
        self.assertIn(
            'empty_attachment = self.fixture_root / "w13-empty-attachment.png"',
            self.source,
        )
        start = self.source.index("    def prove_attachment_failure(")
        end = self.source.index("    def attachment_message(", start)
        journey = self.source[start:end]
        self.assertIn("before_ids == staged_ids == after_retry_ids", journey)
        self.assertIn('self.click_element("alice", buttons[0])', journey)
        self.assertIn('data-chat-attachment-attempt', journey)
        self.assertIn('evidence["retainedAttempt"] > staged_attempt', journey)
        self.assertIn("and bool(preview)", journey)
        self.assertIn("and retained_preview == preview", journey)
        self.assertIn(
            "failed attachment draft retained after retry",
            journey,
        )
        self.assertIn('evidence["retainedStatus"] == "failed"', journey)
        self.assertIn("len(buttons) >= 2", journey)
        self.assertIn("len(retained_buttons) >= 2", journey)
        self.assertIn(
            'self.click_element("alice", retained_buttons[1])',
            journey,
        )
        self.assertIn(
            "failed attachment draft removed before the success journey",
            journey,
        )
        self.assertIn(
            "data-chat-attachment-attempt={item.attempt}",
            self.chat_composer,
        )
        self.assertNotIn(
            'self.assert_condition("attachment_failure_draft_retained", True)',
            journey,
        )

        retry_index = self.chat_composer.index(
            "onActivate={() => retryDraft(item.id)}"
        )
        remove_index = self.chat_composer.index(
            "onActivate={() => removeDraft(item.id)}",
            retry_index,
        )
        self.assertLess(retry_index, remove_index)

    def test_runtime_audit_fails_closed_on_missing_resources(self) -> None:
        self.assertIn('"runtime log missing"', self.source)
        self.assertIn('"runtime log empty"', self.source)
        self.assertIn(
            're.compile(r"active conversation membership required")',
            self.source,
        )
        self.assertIn(
            're.compile(r"/conversation/members")',
            self.source,
        )
        self.assertIn(r"unhandled(?: promise)? rejection", self.source)
        self.assertIn(
            "self.runtime_binding.finalize_cleanup(",
            self.source,
        )
        self.assertIn('bool(result["storageReleased"])', self.source)
        self.assertIn('self.write_json_evidence("cleanup", result)', self.source)
        self.assertIn("native_runtime_source_identity(", self.source)
        launch_start = self.source.index("    def launch_actor(")
        launch_end = self.source.index("    def restart_actor(", launch_start)
        launch_source = self.source[launch_start:launch_end]
        self.assertLess(
            launch_source.index(
                "self.runtime_binding.create_bound_session("
            ),
            launch_source.index("self.runtime_instances.append(client)"),
        )
        self.assertLess(
            launch_source.index("self.runtime_launches.append(attempt)"),
            launch_source.index(
                "self.client_lifecycles.mark_live(client)"
            ),
        )
        cleanup_start = self.source.index("    def cleanup_clients(")
        cleanup_end = self.source.index("    def run(", cleanup_start)
        cleanup_source = self.source[cleanup_start:cleanup_end]
        self.assertLess(
            cleanup_source.index(
                "self.client_lifecycles.release(client)"
            ),
            cleanup_source.index("self.audit_runtime_logs()"),
        )
        self.assertIn(
            'self.write_json_evidence(\n'
            '            "runtime-launch-ledger",',
            cleanup_source,
        )
        self.assertNotIn(
            'self.step("runtime.logs.clean"',
            self.source,
        )

    def test_product_wait_preserves_rejected_projection_and_exact_result(self) -> None:
        gate = object.__new__(NativeProductClosureGate)
        gate.steps = []
        gate.report = new_report(gate.gate_id)
        gate._step_observation_sequence = 0
        gate.manifest = {"source": {"commit": "test", "workspaceDigest": "clean"}}
        projections = iter([
            [{"id": "unexpected", "content": "visible extra row"}],
            [{"id": "expected", "content": "required row"}],
        ])

        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ) as write_observation:
            result = gate.wait_step(
                lambda: next(projections),
                "alice.exact-transcript",
                expected={"messageIds": ["expected"]},
                ready=lambda value: [item["id"] for item in value] == ["expected"],
                timeout=1,
                interval=0,
            )

        observations = [
            json.loads(call.args[1]) for call in write_observation.call_args_list
        ]
        predicates = [
            item["predicate"] for item in observations if item["state"] == "PREDICATE"
        ]
        self.assertEqual(predicates[0]["observed"][0]["id"], "unexpected")
        self.assertFalse(predicates[0]["accepted"])
        self.assertTrue(predicates[-1]["accepted"])
        self.assertEqual(result, [{"id": "expected", "content": "required row"}])
        self.assertNotIn("firstFailedStep", gate.report.runtime)
        self.assertEqual(
            len({call.args[0] for call in write_observation.call_args_list}),
            len(observations),
        )
        self.assertTrue(all(
            item["proofStatus"] == "NOT_APPLICABLE" for item in observations
        ))

    def test_product_nested_wait_keeps_first_failure_and_actual_exception(self) -> None:
        gate = object.__new__(NativeProductClosureGate)
        gate.steps = []
        gate.report = new_report(gate.gate_id)
        gate._step_observation_sequence = 0
        gate.manifest = {"source": {"commit": "test", "workspaceDigest": "clean"}}

        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ) as write_observation, self.assertRaisesRegex(GateError, "receiver unavailable"):
            gate.step(
                "transcript.thread.ui",
                lambda: gate.wait_step(
                    lambda: (_ for _ in ()).throw(GateError("receiver unavailable")),
                    "bob.visible-message",
                    expected={"messageIdPresent": True},
                    timeout=0.01,
                    interval=0,
                ),
            )

        observations = [
            json.loads(call.args[1]) for call in write_observation.call_args_list
        ]
        sample = next(
            item["predicate"] for item in observations if item["state"] == "PREDICATE"
        )
        self.assertEqual(sample["errorType"], "GateError")
        self.assertEqual(sample["error"], "receiver unavailable")
        self.assertFalse(sample["accepted"])
        self.assertEqual(gate.report.runtime["firstFailedStep"], "bob.visible-message")

    def transcript_gate(self, bob_panel: dict[str, object] | None = None) -> NativeProductClosureGate:
        gate = object.__new__(NativeProductClosureGate)
        gate.steps = []
        gate.report = new_report(gate.gate_id)
        gate._step_observation_sequence = 0
        gate.manifest = {"source": {"commit": "test", "workspaceDigest": "clean"}}
        gate.structured_evidence = {}
        gate.localization_checks = {}
        gate.clients = {"alice": Mock(), "bob": Mock()}
        gate.composer_send = Mock()
        gate.click_message_action = Mock()
        gate.click = Mock()
        for actor, client in gate.clients.items():
            row = Mock()
            row.get_attribute.side_effect = lambda name, actor=actor: {
                "data-message-thread-reply-count": "1",
                "data-message-thread-reply-ids": (
                    "reply"
                    if any(
                        call.args == (actor, "bob-root", "thread")
                        for call in gate.click_message_action.call_args_list
                    )
                    else ""
                ),
            }.get(name)
            client.find_element.return_value = row
            client.find_elements.return_value = []
            client.is_alive.return_value = True
            client.driver.execute_script.return_value = "visible thread"
        gate.wait_message_text = Mock(side_effect=[
            {"id": "alice-root"}, {"id": "alice-root"},
            {"id": "bob-root"}, {"id": "bob-root"},
        ])
        panel = {
            "root": "bob-root",
            "count": 1,
            "ids": ["reply"],
            "orders": [0, 1],
            "replies": [{"id": "reply", "content": f"w13-reply-{os.getpid()}", "order": 1}],
        }
        gate.read_thread_panel = Mock(side_effect=[panel, bob_panel or panel])
        gate.transcript = Mock(return_value=[
            {"id": "alice-root", "sequence": 1, "content": f"w13-root-{os.getpid()}"},
            {"id": "bob-root", "sequence": 2, "content": f"w13-bob-{os.getpid()}"},
        ])
        return gate

    def test_thread_reply_is_read_from_both_visible_panels(self) -> None:
        gate = self.transcript_gate()
        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ):
            result = gate.prove_transcript_thread("group")

        self.assertEqual(result, ("alice-root", "bob-root"))
        self.assertEqual(gate.wait_message_text.call_count, 4)
        self.assertEqual(
            [call.args for call in gate.click_message_action.call_args_list],
            [
                ("alice", "bob-root", "reply"),
                ("alice", "bob-root", "thread"),
                ("bob", "bob-root", "thread"),
            ],
        )
        self.assertEqual(
            set(gate.structured_evidence["transcriptThread"]["receiverPanels"]),
            {"alice", "bob"},
        )
        self.assertEqual(
            gate.structured_evidence["transcriptThread"]["receiverSummaries"],
            {
                "alice": {"count": 1, "ids": ["reply"]},
                "bob": {"count": 1, "ids": ["reply"]},
            },
        )
        self.assertTrue(all(assertion.passed for assertion in gate.report.assertions))
        self.assertEqual(gate.localization_checks, {"thread": {"alice": []}})
        self.assertNotIn("data-thread-preview-message-", self.source)

    def test_thread_reply_rejects_divergent_receiver_content(self) -> None:
        gate = self.transcript_gate({
            "root": "bob-root", "count": 1, "ids": ["reply"], "orders": [0, 1],
            "replies": [{"id": "reply", "content": "wrong receiver text", "order": 1}],
        })

        def one_probe(predicate, description, timeout, interval):
            value = predicate()
            if value is None:
                raise GateError(description)
            return value

        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ), patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner.wait_until",
            side_effect=one_probe,
        ), self.assertRaisesRegex(GateError, "bob.exact-thread-panel"):
            gate.prove_transcript_thread("group")

        self.assertEqual(gate.report.runtime["firstFailedStep"], "bob.exact-thread-panel")
        self.assertNotIn("transcriptThread", gate.structured_evidence)

    def test_recovered_thread_summary_is_read_after_visible_panel_load(self) -> None:
        gate = self.transcript_gate()
        self.assertEqual(gate.read_thread_summary("alice", "bob-root")["ids"], [])
        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ):
            snapshot = gate.thread_snapshot("alice", "bob-root")
        self.assertEqual(snapshot["summary"], {"count": 1, "ids": ["reply"]})
        self.assertEqual(snapshot["panel"]["ids"], snapshot["summary"]["ids"])
        gate.click.assert_called_once_with("alice", "[data-chat-thread-close]")

    def test_recovery_waits_for_cold_image_decode_before_snapshot(self) -> None:
        gate = self.transcript_gate()
        pending = {
            "id": "image-message", "count": 1, "content": "",
            "attachments": [{
                "id": "image", "kind": "image", "state": "remote",
                "imageCount": 1, "imageLoaded": False,
            }],
        }
        loaded = json.loads(json.dumps(pending))
        loaded["attachments"][0]["imageLoaded"] = True
        gate.attachment_message = Mock(side_effect=[pending, loaded])

        def poll(predicate, description, timeout, interval):
            self.assertEqual(timeout, 180)
            self.assertIsNone(predicate())
            return predicate()

        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ) as write_observation, patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner.wait_until",
            side_effect=poll,
        ):
            value = gate.recovered_attachment_message("alice", 1, "image-message")
        self.assertEqual(value, loaded)
        samples = [
            json.loads(call.args[1])["predicate"]
            for call in write_observation.call_args_list
            if json.loads(call.args[1])["state"] == "PREDICATE"
        ]
        self.assertEqual([sample["accepted"] for sample in samples], [False, True])
        self.assertFalse(samples[0]["observed"]["attachments"][0]["imageLoaded"])
        self.assertTrue(samples[1]["observed"]["attachments"][0]["imageLoaded"])

    def test_recovery_rejects_missing_broken_or_foreign_attachment_rows(self) -> None:
        valid = {
            "id": "image-message", "count": 1, "content": "",
            "attachments": [{
                "id": "image", "kind": "image", "state": "remote",
                "imageCount": 1, "imageLoaded": True,
            }],
        }
        rejected = [None, {**valid, "id": "foreign-message"}, {**valid, "count": 2}]
        for field, value in (("imageCount", 0), ("imageLoaded", False), ("id", "")):
            row = json.loads(json.dumps(valid))
            row["attachments"][0][field] = value
            rejected.append(row)
        rejected.append({**valid, "attachments": []})

        def reject(predicate, description, timeout, interval):
            self.assertIsNone(predicate())
            raise GateError(description)

        for row in rejected:
            with self.subTest(row=row):
                gate = self.transcript_gate()
                gate.attachment_message = Mock(return_value=row)
                with patch(
                    "tooling.acceptance.gates.chat.native_product_closure_runner."
                    "write_current_artifact",
                ), patch(
                    "tooling.acceptance.gates.chat.native_product_closure_runner.wait_until",
                    side_effect=reject,
                ), self.assertRaisesRegex(GateError, "recovered-attachment-render"):
                    gate.recovered_attachment_message("alice", 1, "image-message")
                self.assertEqual(
                    gate.report.runtime["firstFailedStep"],
                    "alice.recovered-attachment-render:image-message",
                )

    def test_every_recovery_snapshot_uses_the_settled_attachment_reader(self) -> None:
        gate = self.transcript_gate()
        gate.reaction_visible = Mock(return_value=True)
        gate.recovered_attachment_message = Mock(return_value={"id": "image-message"})
        gate.attachment_message = Mock(side_effect=AssertionError("unsettled read"))
        gate.thread_snapshot = Mock(return_value={"summary": {}, "panel": {}})
        value = gate.conversation_snapshot(
            "alice", "bob-root", "bob-root", "emoji", {"image-message": 2},
        )
        gate.recovered_attachment_message.assert_called_once_with("alice", 2, "image-message")
        self.assertEqual(value["attachments"], {"image-message": {"id": "image-message"}})
        gate.attachment_message.assert_not_called()

    def test_thread_summary_must_still_match_the_loaded_panel_ids(self) -> None:
        gate = self.transcript_gate()
        gate.clients["bob"].find_element.return_value.get_attribute.side_effect = {
            "data-message-thread-reply-count": "1",
            "data-message-thread-reply-ids": "different-reply",
        }.get

        def one_probe(predicate, description, timeout, interval):
            value = predicate()
            if value is None:
                raise GateError(description)
            return value

        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ), patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner.wait_until",
            side_effect=one_probe,
        ), self.assertRaisesRegex(GateError, "bob.exact-thread-summary"):
            gate.prove_transcript_thread("group")
        self.assertNotIn("transcriptThread", gate.structured_evidence)

    def test_product_failure_remains_primary_when_cleanup_also_fails(self) -> None:
        gate = object.__new__(NativeProductClosureGate)
        gate.steps = []
        gate.report = new_report(gate.gate_id)
        gate._step_observation_sequence = 0
        gate.manifest = {"source": {"commit": "test", "workspaceDigest": "clean"}}

        with patch(
            "tooling.acceptance.gates.chat.native_product_closure_runner."
            "write_current_artifact",
        ) as write_observation, self.assertRaisesRegex(GateError, "group timed out"):
            gate.step(
                "group.create.ui",
                lambda: (_ for _ in ()).throw(GateError("group timed out")),
            )

        observations = [
            json.loads(call.args[1]) for call in write_observation.call_args_list
        ]
        self.assertEqual(
            [observation["state"] for observation in observations],
            ["STARTED", "FAILED"],
        )
        self.assertTrue(all(
            observation["proofStatus"] == "NOT_APPLICABLE"
            for observation in observations
        ))
        self.assertEqual(gate.report.runtime["firstFailedStep"], "group.create.ui")
        self.assertEqual(
            gate.report.runtime["steps"],
            [{
                "step": "group.create.ui",
                "status": "fail",
                "error": "group timed out",
            }],
        )
        self.assertIn(
            "cleanup = cleanup_preserving_primary_failure(",
            self.source,
        )
        self.assertIn('self.report.runtime["cleanup"] = result', self.source)

    def test_group_creation_tracks_accepted_pending_projection(self) -> None:
        self.assertIn(
            "trackPendingGroupCreation(conversationId, created.commandId);",
            self.create_group_modal,
        )
        self.assertIn(
            "if (created.state === 'pending')",
            self.create_group_modal,
        )
        self.assertIn(
            "if (created.state === 'failed') {",
            self.create_group_modal,
        )
        self.assertIn(
            "conversation => conversation.conversationId === conversationId",
            self.create_group_modal,
        )
        self.assertIn(
            "t('chat.social.createGroup.accepted')",
            self.create_group_modal,
        )
        self.assertIn("void loadGroups().then(() => {", self.create_group_modal)
        self.assertNotIn("await loadGroups();", self.create_group_modal)
        self.assertNotIn("await loadSessions();", self.create_group_modal)
        browser_group_create = self.http_gateway[
            self.http_gateway.index('"messaging_create_group" => {'):
            self.http_gateway.index('"messaging_membership_transition" => {')
        ]
        self.assertIn(
            "parse_args::<",
            browser_group_create,
        )
        self.assertIn(
            "MessagingCreateGroupInput",
            browser_group_create,
        )
        self.assertIn(
            "messaging_create_group_with_engine(",
            browser_group_create,
        )
        self.assertNotIn("ulid::Ulid::new()", browser_group_create)

    def test_conversation_pane_stays_inside_the_native_viewport(self) -> None:
        # The native window owns the hard geometry floor: below 360x480 the web
        # surface never renders, so no pane can overflow the native viewport.
        window = self.desktop_tauri_config["app"]["windows"][0]
        self.assertLessEqual(window["minWidth"], 360)
        self.assertLessEqual(window["minHeight"], 480)

        # Rail width moved out of inline styles into CSS. Inline pixel locks
        # would defeat the media-query single-pane swap below 720px.
        self.assertNotIn("CHAT_RAIL_WIDTH", self.chat_session_list)
        self.assertNotIn('style={{ width:', self.chat_session_list)

        # chat.css owns the fixed desktop rail and the narrow navigation
        # contract: the catalog is the base layer, data-narrow-open slides the
        # conversation in from the right as a persistent overlay.
        chat_css = CHAT_CSS.read_text(encoding="utf-8")
        self.assertIn("width: var(--pt-chat-rail-width, 300px);", chat_css)
        self.assertIn("flex: 0 0 var(--pt-chat-rail-width, 300px);", chat_css)
        self.assertIn(".sc-chat-work", chat_css)
        # WeChat-style push: parked off-screen with a transform, never a
        # display:none flip, and slid to rest when data-narrow-open is set.
        self.assertIn("transform: translateX(var(--sc-work-x));", chat_css)
        self.assertIn("overflow: clip;", chat_css)
        self.assertNotIn("data-narrow='true'", chat_css)

        # The page state machine drives the swap attributes from the media
        # query, and the message area renders the tile that returns to catalog.
        page = SOCIAL_CHAT_PAGE.read_text(encoding="utf-8")
        self.assertIn("useDrawerAssembly", page)
        self.assertIn('data-drawer-assembly="shared"', page)
        self.assertIn("assembly.back()", page)
        self.assertIn("data-chat-narrow-back", self.chat_message_area)
        self.assertIn("onBack", self.chat_message_area)

    def test_session_list_error_is_bounded_and_replaces_empty_state(self) -> None:
        self.assertIn("data-chat-session-list-error", self.chat_session_list)
        self.assertIn("data-chat-session-list-retry", self.chat_session_list)
        self.assertIn(
            "loadError && visibleConversations.length > 0",
            self.chat_session_list,
        )
        self.assertIn(
            "loadError && visibleConversations.length === 0",
            self.chat_session_list,
        )
        self.assertIn('className="sc-list-error__text"', self.chat_session_list)
        self.assertIn("'chat.social.sessionList.loadFailed'", self.chat_session_list)
        css = CHAT_CSS.read_text(encoding="utf-8")
        error_box = css.split(".sc-list-error {", 1)[1].split("}", 1)[0]
        error_text = css.split(".sc-list-error__text {", 1)[1].split("}", 1)[0]
        self.assertIn("width: 100%;", error_box)
        self.assertIn("min-width: 0;", error_box)
        self.assertIn("min-width: 0;", error_text)
        self.assertNotIn("<Alert", self.chat_session_list)

    def test_native_product_gate_rejects_visible_i18n_keys(self) -> None:
        localization_start = self.source.index(
            "    def capture_visible_localization(",
        )
        localization_end = self.source.index(
            "    def bind_recovered_device(",
            localization_start,
        )
        localization_source = self.source[localization_start:localization_end]
        self.assertIn("document.body?.innerText", localization_source)
        self.assertIn("visible_ui_has_no_i18n_keys", localization_source)
        self.assertIn(
            "covered == REQUIRED_LOCALIZATION_CHECKPOINTS",
            localization_source,
        )
        self.assertIn("client is None or not client.is_alive()", localization_source)
        self.assertNotIn("for actor, client in self.clients.items()", localization_source)
        expected_checkpoints = {
            "localization_checkpoint, (actor,)",
            '"direct-open", ("alice",)',
            '"group-create", ("alice",)',
            '"group-open", ("alice", "bob")',
            '"thread", ("alice",)',
            '"reaction-error", ("alice",)',
            '"identity", ("alice", "bob")',
            '"background-picker", (actor,)',
            '"background-failure", ("alice",)',
            '"settings", ("alice",)',
            '"attachment-failure", ("alice",)',
            '"attachments", ("alice", "bob")',
            '"offline", ("alice", "bob")',
            '"restart", ("alice", "bob")',
            '"conversation-local-clear", ("alice", "bob")',
            '"recovery-create", (actor,)',
            '"recovery-restore", (actor,)',
            '"alice2", ("alice2",)',
        }
        for checkpoint in expected_checkpoints:
            self.assertIn(
                f"self.capture_visible_localization({checkpoint})",
                self.source,
            )
        self.assertIn(
            'self.localization_checks.setdefault("reaction-picker", {})[actor] = []',
            self.source,
        )
        self.assertIn(
            'self.step("localization.visible", self.prove_visible_localization)',
            self.source,
        )
        second_device_step = self.source.index(
            'self.step(\n'
            '                "alice.second-device.recovery.ui",'
        )
        localization_step = self.source.index(
            'self.step("localization.visible", self.prove_visible_localization)'
        )
        self.assertLess(second_device_step, localization_step)
        self.assertEqual(
            self.desktop_tauri_config["bundle"]["resources"][
                "../../../packages/locales/"
            ],
            "i18n/",
        )

    def test_conversation_search_opens_and_reuses_one_direct(self) -> None:
        self.assertIn("data-chat-session-search", self.chat_session_list)
        self.assertIn("data-chat-search-result", self.chat_search_dropdown)
        self.assertIn(
            "data-chat-search-result-id={conversation.id}",
            self.chat_search_dropdown,
        )
        self.assertIn(
            "data-chat-search-result-peer-ptid={conversation.peerPtid || ''}",
            self.chat_search_dropdown,
        )
        self.assertIn(
            "const friendIdentities = useMemo(",
            self.chat_session_list,
        )
        self.assertIn(
            "projectChatFriendContacts({",
            self.chat_session_list,
        )
        self.assertIn(
            "conversationWithActorIdentity(conversation, identity)",
            self.chat_session_list,
        )
        self.assertNotIn(
            "const profile = peerProfiles[peerId];",
            self.chat_session_list,
        )
        self.assertIn(
            'data-chat-search-result-peer-ptid="{peer_ptid}"',
            self.source,
        )
        self.assertNotIn("data-chat-search-result-peer-did", self.source)
        journey_start = self.source.index(
            "    def prove_conversation_search_open("
        )
        journey_end = self.source.index(
            "    def open_group_through_ui(",
            journey_start,
        )
        journey = self.source[journey_start:journey_end]
        self.assertEqual(journey.count("self.search_contact_result("), 2)
        self.assertIn(
            "second_conversation_id == first_conversation_id",
            journey,
        )
        self.assertIn('"conversation_search_open_exact"', journey)
        self.assertIn('"error.unknown"', journey)
        self.assertIn('"conversation action failed"', journey)
        self.assertIn("LOCALIZATION_KEY_PATTERN.search", journey)
        self.assertIn("|provider|", self.source)
        self.assertIn("|error|errors|", self.source)
        self.assertIn(
            'self.write_json_evidence("direct-search-reuse", direct_search)',
            self.source,
        )
        self.assertIn('"alice-direct-search-first"', journey)
        self.assertIn('"alice-direct-search-second"', journey)
        self.assertIn(
            'client.find_elements("[data-chat-conversation-pane]")',
            self.source,
        )
        self.assertNotIn(
            '[data-chat-conversation-pane][data-session-security="ready"]',
            self.source,
        )
        self.assertIn('"securityState": (', self.source)
        self.assertIn('"sessionRows": len(session_rows)', self.source)
        for forbidden in (
            "call_async_harness",
            "gateway_read(",
            "__PT_ACCEPTANCE_STORE__",
            ".getState(",
            ".setState(",
            ".click()",
        ):
            self.assertNotIn(forbidden, journey)

    def test_message_action_anchor_includes_reaction_and_metadata_rows(self) -> None:
        anchor_index = self.message_row.index("data-message-action-anchor")
        bubble_index = self.message_row.index("data-message-content", anchor_index)
        metadata_index = self.message_row.index(
            "formatChatMessageTime(message.sentAtMs, 'main')", bubble_index
        )
        rail_index = self.message_row.index("<MessageInteractionRail", metadata_index)
        self.assertLess(anchor_index, bubble_index)
        self.assertLess(bubble_index, metadata_index)
        self.assertLess(metadata_index, rail_index)
        self.assertIn(
            "data-message-reaction={emoji}",
            self.message_row,
        )
        self.assertIn(
            "data-message-reaction-state={reactionMutationPhase || 'idle'}",
            self.message_row,
        )
        self.assertNotIn("ref={messageContentRef}", self.message_row)
        self.assertIn("const REACTION_PICKER_COLUMNS = 6", self.message_action_overlay)
        self.assertIn(
            "aria-label={t('chat.social.messageArea.actionReact')}",
            self.message_action_overlay,
        )
        self.assertIn('aria-haspopup="dialog"', self.message_action_overlay)

    def test_toolbar_initial_focus_is_one_shot_per_activation(self) -> None:
        focus_ref = self.message_action_overlay.index(
            "const focusedActivationRef = useRef<MessageActionTarget | null>(null);"
        )
        focus_effect = self.message_action_overlay.index(
            "if (!target?.requestFocus || !geometry || pickerOpen) return;",
            focus_ref,
        )
        activation_guard = self.message_action_overlay.index(
            "if (focusedActivationRef.current === target) return;",
            focus_effect,
        )
        activation_mark = self.message_action_overlay.index(
            "focusedActivationRef.current = target;",
            activation_guard,
        )
        toolbar_focus = self.message_action_overlay.index(
            "surfaceRef.current?.querySelector<HTMLButtonElement>"
            "('[data-message-action]')?.focus();",
            activation_mark,
        )

        self.assertLess(focus_effect, activation_guard)
        self.assertLess(activation_guard, activation_mark)
        self.assertLess(activation_mark, toolbar_focus)

    def test_keyboard_navigation_uses_one_target_bound_sequence(self) -> None:
        keyboard_path_start = self.source.index(
            "def prove_keyboard_reaction_picker(",
        )
        keyboard_path_end = self.source.index(
            "def reaction_visible(",
            keyboard_path_start,
        )
        keyboard_path = self.source[keyboard_path_start:keyboard_path_end]
        row_focus = keyboard_path.index(
            '"arguments[0].focus({ preventScroll: true });"'
        )
        row_focus_wait = keyboard_path.index(
            "return document.activeElement === row && Boolean(toolbar);",
            row_focus,
        )
        semantic_post = keyboard_path.index(
            "client.semantic_key_sequence(",
            row_focus_wait,
        )
        semantic_keys = keyboard_path.index(
            "Keys.ENTER,\n"
            "                Keys.TAB,\n"
            "                Keys.ENTER,",
            semantic_post,
        )
        sequence_post = keyboard_path.index(
            "self.native_adapter.post_key_sequence_to_process(\n"
            "                process_id,\n"
            "                (",
            semantic_keys,
        )
        sequence_keys = keyboard_path.index(
            "NativeKey.ENTER,\n"
            "                    NativeKey.TAB,\n"
            "                    NativeKey.ENTER,",
            sequence_post,
        )
        picker_wait = keyboard_path.index(
            "snapshot = self.wait_step(",
            sequence_keys,
        )
        self.assertNotIn("self.click_element(actor, row)", keyboard_path)
        self.assertLess(row_focus, row_focus_wait)
        self.assertLess(row_focus_wait, semantic_post)
        self.assertLess(semantic_post, semantic_keys)
        self.assertLess(semantic_keys, sequence_post)
        self.assertLess(sequence_post, sequence_keys)
        self.assertLess(sequence_keys, picker_wait)
        self.assertIn(
            "interval_seconds=NATIVE_KEY_SEQUENCE_INTERVAL_SECONDS",
            keyboard_path,
        )
        self.assertNotIn("self.native_adapter.post_key(", keyboard_path)
        self.assertNotIn(
            "self.native_adapter.post_key_to_process(",
            keyboard_path,
        )

    def test_reaction_selection_uses_atomic_native_keyboard_sequences(self) -> None:
        selection_start = self.source.index(
            "def prove_keyboard_reaction_picker(",
        )
        selection_end = self.source.index(
            "def reaction_visible(",
            selection_start,
        )
        selection_source = self.source[selection_start:selection_end]
        reaction_start = self.source.index("def prove_reaction(")
        reaction_end = self.source.index(
            "def prove_identity_station(",
            reaction_start,
        )
        reaction_source = self.source[reaction_start:reaction_end]

        normalized_selection = " ".join(selection_source.split())
        self.assertIn(
            "client.semantic_key_sequence( row, Keys.ENTER, Keys.TAB, "
            "Keys.ENTER, Keys.ENTER, "
            "interval_seconds=NATIVE_KEY_SEQUENCE_INTERVAL_SECONDS, )",
            normalized_selection,
        )
        self.assertIn(
            "self.native_adapter.post_key_sequence_to_process( process_id, "
            "( NativeKey.ENTER, NativeKey.TAB, NativeKey.ENTER, "
            "NativeKey.ENTER, )",
            normalized_selection,
        )
        self.assertEqual(selection_source.count("Keys.ENTER"), 3)
        self.assertEqual(selection_source.count("Keys.TAB"), 1)
        self.assertEqual(selection_source.count("NativeKey.ENTER"), 3)
        self.assertEqual(selection_source.count("NativeKey.TAB"), 1)
        self.assertIn('f"{actor}.reaction-keyboard-selection"', selection_source)
        self.assertIn('str(event["target"]["emoji"])', selection_source)
        self.assertIn('overlayMessageId:', selection_source)
        self.assertIn("reaction_picker_localized", selection_source)
        self.assertIn("return str(selected_emoji)", selection_source)
        self.assertEqual(
            reaction_source.count(
                "self.prove_keyboard_reaction_picker("
            ),
            2,
        )

    def test_reaction_connection_loss_proves_automatic_exact_retry(self) -> None:
        reaction_start = self.source.index("def prove_reaction(")
        reaction_end = self.source.index(
            "def prove_identity_station(",
            reaction_start,
        )
        reaction_source = self.source[reaction_start:reaction_end]

        self.assertIn(
            "return bool(error_surfaces and controlled_loss)",
            reaction_source,
        )
        self.assertIn(
            '"reaction automatic retry convergence"',
            reaction_source,
        )
        self.assertIn("len(recovered_candidates) != 1", reaction_source)
        self.assertIn(
            'recovered_candidates[0].get("commandId") != reaction_command',
            reaction_source,
        )
        self.assertIn('recovered_outbox.get("commandSha256") != failed_outbox.get("commandSha256")', reaction_source)
        self.assertIn('proxy_evidence.get("forwardedConnections")', reaction_source)
        self.assertNotIn("forwarded_paths", reaction_source)
        self.assertNotIn(
            "f'[data-message-reaction-retry=\"{message_id}\"]'",
            reaction_source,
        )

    def test_attachment_ledger_binds_outcome_engine_and_dom_ids(self) -> None:
        self.assertIn(
            "data-chat-send-outcome-message-id",
            self.chat_composer,
        )
        self.assertIn(
            '"messageId": composer.get_attribute(',
            self.source,
        )
        self.assertIn(
            'str(outcome["messageId"])',
            self.source,
        )
        self.assertIn(
            'str(text_outcome["messageId"])',
            self.source,
        )
        self.assertIn("== set(outcome[\"ids\"])", self.source)
        self.assertIn("!= set(text_outcome[\"ids\"])", self.source)
        self.assertIn("engine_attachment_ids != expected_attachment_ids", self.source)

    def test_narrow_thread_panel_keeps_native_controls_in_viewport(self) -> None:
        chat_page = (
            ROOT / "apps/desktop/src/pages/SocialChatPage.tsx"
        ).read_text(encoding="utf-8")
        leaf_css = CHAT_LEAF_CSS.read_text(encoding="utf-8")
        self.assertIn("data-chat-side-panel-open=", chat_page)
        self.assertIn("data-drawer-catalog", chat_page)
        self.assertIn("<ChatLeafFrame width={pose.leafWidth} offset={pose.leafX}", chat_page)
        # The old single composite inert expression was split by surface. The
        # same fail-closed invariant survives in each branch: a catalog, work
        # area, or leaf transition that is not fully interactive must stay
        # inert and aria-hidden so native controls cannot be driven.
        self.assertIn(
            "inert={!pose.catalogInteractive}\n"
            "        aria-hidden={!pose.catalogInteractive}",
            chat_page,
        )
        self.assertIn(
            "inert={!assembly.open || assembly.navigation < 1}\n"
            "        aria-hidden={!assembly.open || assembly.navigation < 1}",
            chat_page,
        )
        self.assertIn(
            "inert={!pose.workInteractive || "
            "(!!assembly.leaf && assembly.leafProgress === 0)}",
            chat_page,
        )
        self.assertIn(
            "aria-hidden={!pose.workInteractive || "
            "(!!assembly.leaf && assembly.leafProgress === 0)}",
            chat_page,
        )
        self.assertIn(
            "visible={!!assembly.leaf || assembly.leafProgress > 0}",
            chat_page,
        )
        self.assertIn(
            "interactive={!!assembly.leaf && assembly.leafProgress >= 1}",
            chat_page,
        )
        self.assertIn(
            "inputReady={assembly.open && assembly.navigation >= 1 && "
            "!!assembly.leaf && assembly.leafProgress >= 1}",
            chat_page,
        )
        # The frame prop is the actual DOM gate: ChatLeafSurface must map a
        # non-interactive transition onto inert/aria-hidden on the leaf root.
        leaf_surface = (
            ROOT / "packages/ui/composite/src/chat/ChatLeafSurface.tsx"
        ).read_text(encoding="utf-8")
        self.assertIn("inert={!interactive}", leaf_surface)
        self.assertIn("aria-hidden={!interactive}", leaf_surface)
        self.assertIn("docked={pose.leafDocked}", chat_page)
        self.assertIn("width: var(--pt-chat-leaf-width);", leaf_css)
        self.assertIn("box-sizing: border-box;", leaf_css)
        self.assertIn("border-inline-start: 1px solid var(--pt-border);", leaf_css)
        uncommented_css = re.sub(r"/\*.*?\*/", "", leaf_css, flags=re.DOTALL)
        thread_rules = re.findall(
            r"\.ptc-chat-leaf\s*>\s*:first-child\s*\{([^}]*)\}", uncommented_css,
        )
        self.assertEqual(len(thread_rules), 1)
        declarations: dict[str, str] = {}
        allowed = {
            "position": "relative", "inset": "auto", "width": "100%", "height": "100%",
            "min-width": "0", "box-sizing": "border-box", "border-inline-start": "0",
        }
        for raw in thread_rules[0].split(";"):
            if not raw.strip():
                continue
            declaration = re.fullmatch(
                r"\s*([a-z-]+)\s*:\s*([a-z0-9%-]+)\s*", raw.lower(), flags=re.ASCII,
            )
            self.assertIsNotNone(declaration, f"Unsupported narrow-thread declaration: {raw!r}")
            name, value = declaration.groups()
            self.assertNotIn(name, declarations, f"Duplicate narrow-thread property: {name}")
            self.assertIn(name, allowed)
            self.assertEqual(value, allowed[name])
            declarations[name] = value
        self.assertEqual(declarations.get("width"), "100%")
        self.assertEqual(declarations.get("min-width"), "0")
        self.assertNotIn("@media (max-width: 960px)", chat_page)

    def test_narrow_thread_standard_rejects_effective_width_overrides(self) -> None:
        original_read = Path.read_text
        css = CHAT_LEAF_CSS.read_text(encoding="utf-8")
        for override in (
            "width: 900px;", "min-width: 900px;",
            "WIDTH: 900px;", "MIN-WIDTH: 900px;",
            "/**/width: 900px;", "min-width/**/: 900px;",
            "width:/**/900px;", "wi/**/dth: 900px;",
            "width: 100%;", "all: initial;", "inline-size: 900px;",
            r"\77 idth: 900px;", "width: 900px !important;",
            "border-inline-start: 900px;",
        ):
            with self.subTest(override=override):
                mutated = re.sub(
                    r"(\.ptc-chat-leaf\s*>\s*:first-child\s*\{[^}]*)(\})",
                    lambda match: match[1] + override + match[2],
                    css, count=1,
                )
                self.assertNotEqual(mutated, css)
                with patch.object(
                    Path, "read_text",
                    lambda path, *args, **kwargs: (
                        mutated if path == CHAT_LEAF_CSS else original_read(path, *args, **kwargs)
                    ),
                ), self.assertRaises(AssertionError):
                    self.test_narrow_thread_panel_keeps_native_controls_in_viewport()

    def test_narrow_thread_standard_accepts_safe_css_case_and_comments(self) -> None:
        original_read = Path.read_text
        css = CHAT_LEAF_CSS.read_text(encoding="utf-8")
        safe = re.sub(
            r"(\.ptc-chat-leaf\s*>\s*:first-child\s*\{)[^}]*(\})",
            r"\1/**/WIDTH:/**/100%; MIN-WIDTH/**/: 0; BORDER-INLINE-START: 0;\2",
            css, count=1,
        )
        self.assertNotEqual(safe, css)
        with patch.object(
            Path, "read_text",
            lambda path, *args, **kwargs: (
                safe if path == CHAT_LEAF_CSS else original_read(path, *args, **kwargs)
            ),
        ):
            self.test_narrow_thread_panel_keeps_native_controls_in_viewport()


CONFIRMED = {
    "surfacePresent": True,
    "surfaceVisible": True,
    "revision": "new-revision",
    "uploadConfirmed": True,
    "protectionConfirmed": True,
    "pending": False,
    "saved": True,
    "backupDisabled": False,
    "restored": False,
    "restoredPresent": False,
    "restoreInputVisible": False,
    "phraseVisible": False,
}


class RecoveryObservationClient:
    def __init__(self, state):
        self.state = state
        self.script = None

    def execute_script(self, script):
        self.script = script
        return self.state


def single_observation(predicate, _description, _timeout):
    value = predicate()
    if not value:
        raise GateError("expected incomplete operation")
    return value


class RecoveryCompletionCounterexamples(unittest.TestCase):
    def backup(self, changes=None, previous="old-revision"):
        state = {**CONFIRMED, **(changes or {})}
        with patch.object(recovery_observation, "wait_until", single_observation):
            return recovery_observation.wait_for_committed_recovery_backup(RecoveryObservationClient(state), previous)

    def restore(self, changes=None):
        state = {**CONFIRMED, "restored": True, **(changes or {})}
        with patch.object(recovery_observation, "wait_until", single_observation):
            return recovery_observation.wait_for_committed_recovery_restore(RecoveryObservationClient(state))

    def test_accepts_new_confirmed_revision_only_after_protection(self):
        self.assertEqual(self.backup()["revision"], "new-revision")

    def test_rejects_preexisting_confirmed_backup(self):
        with self.assertRaises(GateError):
            self.backup(previous="new-revision")

    def test_rejects_unknown_revision(self):
        for revision in (None, "", " ", 42):
            with self.subTest(revision=revision), self.assertRaises(GateError):
                self.backup({"revision": revision})

    def test_rejects_upload_without_protection(self):
        with self.assertRaises(GateError):
            self.backup({"protectionConfirmed": False})

    def test_rejects_pending_revision_despite_previous_success_tags(self):
        with self.assertRaises(GateError):
            self.backup({"pending": True})

    def test_rejects_backup_while_phrase_remains_revealed(self):
        with self.assertRaises(GateError):
            self.backup({"phraseVisible": True})

    def test_rejects_disappearance_or_unrelated_dialog_as_restore_completion(self):
        with self.assertRaises(GateError):
            self.restore({"restored": False, "restoreInputVisible": False})

    def test_rejects_hidden_surface_even_with_committed_state(self):
        with self.assertRaises(GateError):
            self.restore({"surfaceVisible": False})

    def test_rejects_restore_result_while_form_remains_open(self):
        with self.assertRaises(GateError):
            self.restore({"restoreInputVisible": True})

    def test_accepts_visible_committed_restore_with_form_closed(self):
        self.assertTrue(self.restore()["restored"])

    def test_restore_start_rejects_prior_restored_marker(self):
        with self.assertRaises(GateError):
            recovery_observation.assert_recovery_restore_open(RecoveryObservationClient({
                **CONFIRMED, "restored": True, "restoreInputVisible": True,
            }))

    def test_restore_start_requires_actual_visible_form(self):
        with self.assertRaises(GateError):
            recovery_observation.assert_recovery_restore_open(RecoveryObservationClient(CONFIRMED))
        recovery_observation.assert_recovery_restore_open(RecoveryObservationClient({
            **CONFIRMED, "surfaceVisible": False, "restoreInputVisible": True,
        }))

    def test_restore_start_rejects_hidden_old_committed_marker(self):
        with self.assertRaises(GateError):
            recovery_observation.assert_recovery_restore_open(RecoveryObservationClient({
                **CONFIRMED, "surfaceVisible": False, "restoreInputVisible": True,
                "restoredPresent": True,
            }))

    def test_observation_excludes_phrase_and_input_contents(self):
        client = RecoveryObservationClient(CONFIRMED)
        recovery_observation.visible_recovery_state(client)
        self.assertNotIn("textContent", client.script)
        self.assertNotIn(".value", client.script)
        self.assertNotIn("invoke(", client.script)
        self.assertNotIn("dispatchEvent", client.script)
        self.assertNotIn(".click(", client.script)

if __name__ == "__main__":
    unittest.main(verbosity=2)
