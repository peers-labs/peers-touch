"""Source checks for the real MCP fixture and its resource identity oracle."""

import base64
import copy
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
import wave
import zlib

from tooling.acceptance.gates.agent.mcp_binding_fixture import (
    SAMPLE_AUDIO_DURATION_SECONDS, sample_contents, sample_resources,
)
from tooling.acceptance.gates.agent.native_agent_runner import JourneyError
from tooling.acceptance.gates.agent.mcp_binding_revocation_journey import (
    actual_calls, approve_call, assert_original_model_media, audio_source_released,
    click_original_audio_play, expose_first_receipt,
    fixture_file, inspect_audio_resource, release_fixture, retained_resources,
)


MARKER = "012345abcdef"


class McpAudioSourceReleaseTests(unittest.TestCase):
    def released(self):
        return {
            "connected": False, "paused": True, "sourceAttributePresent": False,
            "sourceObjectPresent": False, "sourceChildren": 0,
            "readyState": 0, "networkState": 0, "currentSourcePresent": True,
        }

    def test_cached_webkit_url_is_not_a_source_after_decoder_and_candidates_are_released(self):
        self.assertTrue(audio_source_released(self.released()))

    def test_every_remaining_playback_or_source_candidate_refuses_release(self):
        for key, value in (
            ("connected", True), ("paused", False), ("sourceAttributePresent", True),
            ("sourceObjectPresent", True), ("sourceChildren", 1),
            ("readyState", 1), ("networkState", 1), ("networkState", 2), ("networkState", 3),
        ):
            with self.subTest(key=key, value=value):
                self.assertFalse(audio_source_released({**self.released(), key: value}))

    def test_missing_release_observation_cannot_pass(self):
        for key in (
            "connected", "paused", "sourceAttributePresent", "sourceObjectPresent",
            "sourceChildren", "readyState", "networkState",
        ):
            with self.subTest(key=key):
                value = self.released()
                del value[key]
                self.assertFalse(audio_source_released(value))


class McpAudioInputFailureTests(unittest.TestCase):
    def geometry(self, y=16, dpr=1, overlap=False):
        return {
            "x": 56, "y": y, "dpr": dpr,
            "mediaRect": {"left": 0, "top": 0, "right": 300, "bottom": 32},
            "workbenchRailRect": {"left": 280, "top": 0, "right": 320, "bottom": 200}
            if overlap else None,
            "workbenchRailOverlapsMedia": overlap,
        }

    def test_rail_covering_trailing_controls_refuses_input_even_when_play_is_clear(self):
        runner = Mock()
        runner.dom_evidence = {}
        adapter = runner.runtime_binding.native_adapter
        adapter.platform = "linux"
        geometry = self.geometry(overlap=True)
        runner.driver.execute_script.return_value = geometry
        with patch(
            "tooling.acceptance.gates.agent.mcp_binding_revocation_journey.NativeElementClick",
        ), self.assertRaisesRegex(JourneyError, "rail overlaps"):
            click_original_audio_play(runner, "audio")
        adapter.content_origin.assert_not_called()
        adapter.post_mouse.assert_not_called()
        self.assertEqual(runner.dom_evidence["mcpAudioPlayTarget"]["mediaRect"], geometry["mediaRect"])
        self.assertEqual(
            runner.dom_evidence["mcpAudioPlayTarget"]["workbenchRailRect"],
            geometry["workbenchRailRect"],
        )

    def test_unknown_native_input_is_not_replayed_and_releases_observation(self):
        runner = Mock()
        runner.dom_evidence = {}
        observed = {"playbackInput": [], "events": []}
        runner.driver.execute_script.side_effect = [None, observed]
        with patch(
            "tooling.acceptance.gates.agent.mcp_binding_revocation_journey.click_original_audio_play",
            side_effect=JourneyError("original input failed"),
        ) as play, self.assertRaisesRegex(JourneyError, "original input failed"):
            inspect_audio_resource(runner, "audio", "original")
        play.assert_called_once_with(runner, "audio")
        runner.press_native_key.assert_not_called()
        runner.click_visible.assert_not_called()
        self.assertEqual(runner.dom_evidence["mcpAudio-original"], observed)

    def test_changed_geometry_refuses_input_before_the_native_play_action(self):
        runner = Mock()
        runner.dom_evidence = {}
        adapter = runner.runtime_binding.native_adapter
        adapter.platform = "linux"
        adapter.content_origin.return_value = (10, 20)
        adapter.window_stack_at_point.return_value.error = ""
        runner.driver.execute_script.side_effect = [
            self.geometry(), self.geometry(y=26),
        ]
        with patch(
            "tooling.acceptance.gates.agent.mcp_binding_revocation_journey.NativeElementClick",
        ), self.assertRaisesRegex(JourneyError, "moved before native input"):
            click_original_audio_play(runner, "audio")
        adapter.post_mouse.assert_not_called()

    def test_unknown_native_play_click_is_not_replayed(self):
        runner = Mock()
        runner.dom_evidence, runner.screenshots = {}, {}
        adapter = runner.runtime_binding.native_adapter
        adapter.platform = "linux"
        adapter.content_origin.return_value = (10, 20)
        adapter.window_stack_at_point.return_value.error = ""
        runner.driver.execute_script.return_value = self.geometry(dpr=2)
        adapter.post_mouse.side_effect = JourneyError("native click failed")
        with patch(
            "tooling.acceptance.gates.agent.mcp_binding_revocation_journey.NativeElementClick",
        ), self.assertRaisesRegex(JourneyError, "native click failed"):
            click_original_audio_play(runner, "audio")
        adapter.post_mouse.assert_called_once()
        self.assertEqual(adapter.post_mouse.call_args.args[1], (122, 52))
        runner.press_native_key.assert_not_called()

    def test_observation_cleanup_failure_keeps_the_original_input_error(self):
        runner = Mock()
        runner.dom_evidence = {}
        runner.driver.execute_script.side_effect = [None, RuntimeError("cleanup failed")]
        with patch(
            "tooling.acceptance.gates.agent.mcp_binding_revocation_journey.click_original_audio_play",
            side_effect=JourneyError("original input failed"),
        ) as play, self.assertRaisesRegex(JourneyError, "original input failed"):
            inspect_audio_resource(runner, "audio", "original")
        self.assertEqual(runner.dom_evidence["mcpAudio-original-cleanupError"], "cleanup failed")
        play.assert_called_once()


class McpReceiptDisclosureTests(unittest.TestCase):
    def runner(self, group_open=None, call_open=True, receipt="Label: original"):
        runner = Mock()
        runner.dom_evidence, runner.screenshots = {}, {}
        group = '[data-pt-agent-tool-call-group="turn"] [data-pt-agent-tool-call-group-toggle]'
        call = '[data-pt-agent-tool-call="call"] [data-pt-agent-tool-call-toggle]'
        body = '[data-pt-agent-tool-call="call"] [data-pt-tool-contents="call"] pre.sc-tool-pre'
        elements = {
            call: Mock(selector=call),
            body: Mock(selector=body),
        }
        expanded = {call: call_open}
        if group_open is not None:
            elements[group] = Mock(selector=group)
            expanded[group] = group_open
        visible = set()
        # A tall card intersects the viewport while its title is above it.
        runner.visible_element_state.return_value = {"text": receipt}
        for selector, element in elements.items():
            element.get_attribute.side_effect = lambda name, key=selector: (
                str(expanded.get(key, False)).lower() if name == "aria-expanded" else None
            )

        def find_elements(_by, selector):
            if selector not in elements or selector == call and expanded.get(group) is False:
                return []
            return [elements[selector]]

        def execute(script, *args):
            if "scrollIntoView" in script:
                visible.add(args[0].selector)
                return None
            return [receipt]

        def wait_visible(selector, _description, **_kwargs):
            if selector not in visible:
                raise JourneyError("original control is outside the viewport")
            return {"selector": selector, "attributes": {
                "aria-expanded": str(expanded.get(selector, False)).lower(),
            }}

        def click_visible(selector, _description):
            if selector not in visible:
                raise JourneyError("original control is outside the viewport")
            expanded[selector] = not expanded[selector]

        runner.driver.find_elements.side_effect = find_elements
        runner.driver.execute_script.side_effect = execute
        runner.wait_visible_element.side_effect = wait_visible
        runner.click_visible.side_effect = click_visible
        return runner

    def test_single_open_receipt_above_viewport_is_read_without_collapsing_it(self):
        runner = self.runner()
        expose_first_receipt(runner, {"turnId": "turn"}, "call", "Label: original")
        runner.click_visible.assert_not_called()
        self.assertEqual(runner.dom_evidence["firstReceipt"]["callId"], "call")
        self.assertEqual(runner.dom_evidence["firstReceipt"]["blocks"], ["Label: original"])

    def test_open_group_does_not_collapse_when_its_card_title_is_above_viewport(self):
        runner = self.runner(group_open=True)
        expose_first_receipt(runner, {"turnId": "turn"}, "call", "Label: original")
        runner.click_visible.assert_not_called()

    def test_closed_group_and_receipt_are_opened_through_their_original_controls(self):
        runner = self.runner(group_open=False, call_open=False)
        expose_first_receipt(runner, {"turnId": "turn"}, "call", "Label: original")
        self.assertEqual([call.args[0] for call in runner.click_visible.call_args_list], [
            '[data-pt-agent-tool-call-group="turn"] [data-pt-agent-tool-call-group-toggle]',
            '[data-pt-agent-tool-call="call"] [data-pt-agent-tool-call-toggle]',
        ])

    def test_visible_receipt_with_changed_contents_cannot_pass(self):
        runner = self.runner(receipt="different result")
        with self.assertRaisesRegex(JourneyError, "lost the first actual result"):
            expose_first_receipt(runner, {"turnId": "turn"}, "call", "Label: original")

    def test_missing_or_duplicate_original_disclosure_cannot_pass(self):
        for count in (0, 2):
            runner = self.runner()
            find = runner.driver.find_elements.side_effect
            runner.driver.find_elements.side_effect = lambda by, selector: (
                find(by, selector) * count if selector.endswith("[data-pt-agent-tool-call-toggle]")
                else find(by, selector)
            )
            with self.assertRaisesRegex(JourneyError, "no unique disclosure"):
                expose_first_receipt(runner, {"turnId": "turn"}, "call", "Label: original")
            runner.click_visible.assert_not_called()

    def test_missing_original_text_contents_cannot_pass(self):
        runner = self.runner()
        find = runner.driver.find_elements.side_effect
        runner.driver.find_elements.side_effect = lambda by, selector: (
            [] if selector.endswith("pre.sc-tool-pre") else find(by, selector)
        )
        with self.assertRaisesRegex(JourneyError, "no typed text contents"):
            expose_first_receipt(runner, {"turnId": "turn"}, "call", "Label: original")


class McpNativeApprovalTests(unittest.TestCase):
    def runner(self):
        runner = Mock()
        runner.dom_evidence, runner.station_readback, runner.screenshots = {}, {}, {}
        return runner

    def test_waits_for_enabled_control_then_observes_the_original_committed_decision(self):
        runner = self.runner()
        disabled = {"attributes": {"disabled": "", "aria-disabled": None}}
        enabled = {"attributes": {"disabled": None, "aria-disabled": None}}
        runner.visible_element_state.side_effect = [disabled, disabled, enabled]
        waiting = {"toolCallId": "call", "status": 2, "decisionRevision": "0"}
        committed = {**waiting, "decisionId": "decision", "decisionRevision": "1", "approved": True}
        with patch("tooling.acceptance.gates.agent.native_agent_runner.time.sleep"), patch(
            "tooling.acceptance.gates.agent.mcp_binding_revocation_journey.turn_diagnostics",
            side_effect=[{"toolCalls": [waiting]}, {"toolCalls": [committed]}],
        ):
            approve_call(runner, {"turnId": "turn"}, waiting)
        runner.click_visible.assert_called_once_with(
            '[data-pt-agent-tool-call="call"] [data-pt-agent-tool-decision="approve"]',
            "approve exactly the original MCP tool call",
        )
        self.assertEqual(runner.station_readback["mcpApprovalAfterClick-call"], committed)
        self.assertEqual(runner.driver.execute_script.call_count, 2)
        self.assertIn("removeEventListener", runner.driver.execute_script.call_args.args[0])

    def test_noop_click_cannot_be_treated_as_accepted_after_expiration(self):
        runner = self.runner()
        runner.visible_element_state.return_value = {"attributes": {"disabled": None, "aria-disabled": None}}
        with patch("tooling.acceptance.gates.agent.mcp_binding_revocation_journey.turn_diagnostics",
                   return_value={"toolCalls": [{"toolCallId": "call", "status": 10}]}):
            with self.assertRaisesRegex(JourneyError, "without accepting"):
                approve_call(runner, {"turnId": "turn"}, {"toolCallId": "call", "decisionRevision": "0"})
        self.assertEqual(runner.driver.execute_script.call_count, 2)
        self.assertIn("removeEventListener", runner.driver.execute_script.call_args.args[0])

    def test_retains_native_hit_observation_without_replaying_an_unknown_click(self):
        runner = self.runner()
        runner.visible_element_state.return_value = {"attributes": {"disabled": None, "aria-disabled": None}}
        observed = {"selector": "original", "events": [
            {"type": "click", "trusted": True, "expectedTarget": False, "tag": "DIV"},
        ]}
        runner.driver.execute_script.side_effect = [None, observed]
        runner.click_visible.side_effect = JourneyError("native input outcome unavailable")
        with self.assertRaisesRegex(JourneyError, "native input outcome unavailable"):
            approve_call(runner, {"turnId": "turn"}, {"toolCallId": "call", "decisionRevision": "0"})
        self.assertEqual(runner.dom_evidence["mcpApprovalInput-call"], observed)
        runner.click_visible.assert_called_once()
        install = runner.driver.execute_script.call_args_list[0].args[0]
        self.assertIn("event.isTrusted", install)
        self.assertNotIn("dispatchEvent", install)
        self.assertNotIn(".click(", install)

    def test_conflicting_decision_does_not_qualify_native_approval(self):
        runner = self.runner()
        runner.visible_element_state.return_value = {"attributes": {"disabled": None, "aria-disabled": None}}
        with patch("tooling.acceptance.gates.agent.mcp_binding_revocation_journey.turn_diagnostics",
                   return_value={"toolCalls": [{
                       "toolCallId": "call", "status": 3, "decisionId": "foreign",
                       "decisionRevision": "1", "approved": False,
                   }]}):
            with self.assertRaisesRegex(JourneyError, "did not commit"):
                approve_call(runner, {"turnId": "turn"}, {"toolCallId": "call", "decisionRevision": "0"})

    def test_observer_read_failure_preserves_the_first_native_action_failure(self):
        runner = self.runner()
        runner.visible_element_state.return_value = {"attributes": {"disabled": None, "aria-disabled": None}}
        runner.driver.execute_script.side_effect = [None, RuntimeError("transport lost")]
        runner.click_visible.side_effect = JourneyError("native input outcome unavailable")
        with self.assertRaisesRegex(JourneyError, "native input outcome unavailable"):
            approve_call(runner, {"turnId": "turn"}, {"toolCallId": "call", "decisionRevision": "0"})
        self.assertEqual(runner.dom_evidence["mcpApprovalInput-call"], {"observationError": "transport lost"})

    def test_actual_observer_records_hit_identity_and_releases_bounded_listeners(self):
        runner = self.runner()
        runner.visible_element_state.return_value = {"attributes": {"disabled": None, "aria-disabled": None}}
        runner.click_visible.side_effect = JourneyError("observation fixture")
        with self.assertRaises(JourneyError):
            approve_call(runner, {}, {"toolCallId": "call"})
        install, release = [call.args[0] for call in runner.driver.execute_script.call_args_list]
        harness = r"""
        const fs = require('fs');
        const scripts = JSON.parse(fs.readFileSync(0, 'utf8'));
        global.window = {};
        const listeners = new Map();
        global.Element = class {
          constructor(tag, own) { this.tagName = tag; this.own = own; }
          closest(selector) { return this.own ? {getAttribute: () =>
            selector.includes('decision') ? 'approve' : 'call'} : null; }
          contains(target) { return target === this; }
          getBoundingClientRect() { return {left: 10, top: 20, right: 60, bottom: 40}; }
        };
        const button = new Element('BUTTON', true), outside = new Element('DIV', false);
        global.document = {
          querySelector: () => button,
          addEventListener: (type, receive, capture) => {
            if (!capture) throw Error('input observation must capture');
            listeners.set(type, receive);
          },
          removeEventListener: (type, receive) => {
            if (listeners.get(type) !== receive) throw Error('foreign listener removal');
            listeners.delete(type);
          },
        };
        new Function(scripts.install)('original', 'owned');
        const click = listeners.get('click');
        click({type: 'click', isTrusted: true, target: outside, clientX: 80, clientY: 50});
        click({type: 'click', isTrusted: true, target: button, clientX: 35, clientY: 30});
        for (let index = 0; index < 20; index++) {
          click({type: 'click', isTrusted: false, target: button, clientX: 35, clientY: 30});
        }
        const observed = new Function(scripts.release)('owned');
        process.stdout.write(JSON.stringify({
          observed, listeners: listeners.size, retained: Object.hasOwn(window, 'owned'),
        }));
        """
        process = subprocess.run(
            ["node", "-e", harness], input=json.dumps({"install": install, "release": release}),
            text=True, capture_output=True, timeout=3, check=True,
        )
        result = json.loads(process.stdout)
        self.assertEqual((result["listeners"], result["retained"]), (0, False))
        events = result["observed"]["events"]
        self.assertEqual(len(events), 12)
        self.assertEqual((events[0]["expectedTarget"], events[0]["toolCallId"]), (False, None))
        self.assertEqual((events[1]["expectedTarget"], events[1]["toolCallId"], events[1]["decision"]),
                         (True, "call", "approve"))
        self.assertEqual((events[1]["trusted"], events[2]["trusted"]), (True, False))


class McpActorFilesystemTests(unittest.TestCase):
    def test_remote_call_oracle_and_release_use_the_bound_actor_filesystem(self):
        binding = Mock()
        runner = SimpleNamespace(runtime_binding=binding, client={"id": "native-actor"})
        root = Path("/native-actor/u20-mcp")
        call = {"name": "read_sample_label", "sample": MARKER, "startedAtNs": 123}
        binding.read_native_file.return_value = (json.dumps(call) + "\n").encode()
        self.assertEqual(actual_calls(runner, root), [call])
        binding.read_native_file.assert_called_once_with("native-actor", root / "u20-calls.jsonl")
        release_fixture(runner, root)
        binding.create_native_fixture_file.assert_called_once_with("native-actor", root / "u20-release", b"")
        binding.read_native_file.return_value = None
        self.assertIsNone(fixture_file(runner, root / "u20-release"))
        self.assertEqual(actual_calls(runner, root), [])

    def test_local_call_oracle_preserves_exact_stdio_log_and_release_marker(self):
        runner = SimpleNamespace(runtime_binding=None)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            self.assertEqual(actual_calls(runner, root), [])
            call = {"name": "read_sample_label", "sample": MARKER}
            (root / "u20-calls.jsonl").write_text(json.dumps(call) + "\n")
            self.assertEqual(actual_calls(runner, root), [call])
            self.assertIsNone(fixture_file(runner, root / "u20-release"))
            release_fixture(runner, root)
            self.assertEqual(fixture_file(runner, root / "u20-release"), b"")

    def test_invalid_receiver_log_is_not_treated_as_absent(self):
        binding = Mock()
        binding.read_native_file.return_value = b"not-json\n"
        runner = SimpleNamespace(runtime_binding=binding, client={"id": "native-actor"})
        with self.assertRaises(json.JSONDecodeError):
            actual_calls(runner, Path("/native-actor/u20-mcp"))


class McpOriginalResourceTests(unittest.TestCase):
    def evidence(self):
        turn = {"conversationId": "topic", "turnId": "turn"}
        refs, artifacts = [], []
        for index, original in enumerate(sample_resources(MARKER)):
            digest = hashlib.sha256(original["bytes"]).hexdigest()
            ref = {"artifact_id": f"original-{index}", "name": original["name"],
                   "mime_type": original["mime"], "size": str(len(original["bytes"])), "sha256": digest}
            refs.append({"resource": ref})
            artifacts.append({
                "artifactId": ref["artifact_id"], "conversationId": "topic", "turnId": "turn",
                "toolCallId": "call", "name": original["name"], "mimeType": original["mime"],
                "size": ref["size"], "sha256": digest, "toolSource": {
                    "conversationId": "topic", "turnId": "turn", "toolCallId": "call",
                    "deviceId": "device", "role": 6,
                },
            })
        call = {"toolCallId": "call", "targetDeviceId": "device",
                "result": json.dumps({"output": {"contents": {"items": refs}}})}
        return turn, call, artifacts

    def test_resolves_four_original_receipt_resources(self):
        turn, call, artifacts = self.evidence()
        self.assertEqual([original for _, original in retained_resources(turn, call, artifacts, MARKER)],
                         sample_resources(MARKER))

    def test_rejects_foreign_dispatch_or_changed_resource_identity(self):
        for field, value in [("conversationId", "foreign"), ("turnId", "foreign"),
                             ("toolCallId", "foreign"), ("size", "1"), ("sha256", "0" * 64),
                             ("mimeType", "text/html")]:
            turn, call, artifacts = self.evidence()
            artifacts[0][field] = value
            with self.assertRaises(ValueError, msg=field):
                retained_resources(turn, call, artifacts, MARKER)
        for field, value in [("conversationId", "foreign"), ("turnId", "foreign"),
                             ("toolCallId", "foreign"), ("deviceId", "foreign"), ("role", 3)]:
            turn, call, artifacts = self.evidence()
            artifacts[0]["toolSource"][field] = value
            with self.assertRaises(ValueError, msg=field):
                retained_resources(turn, call, artifacts, MARKER)

    def test_rejects_duplicate_missing_or_browser_resource(self):
        for alteration in ["duplicate", "missing", "browser"]:
            turn, call, artifacts = self.evidence()
            if alteration == "duplicate":
                artifacts.append(copy.deepcopy(artifacts[0]))
            elif alteration == "missing":
                artifacts.pop()
            else:
                artifacts[0]["browserSource"] = {"tabId": "another-source"}
            with self.assertRaises(ValueError, msg=alteration):
                retained_resources(turn, call, artifacts, MARKER)

    def test_original_media_has_decodable_png_and_wav_bodies(self):
        resources = sample_resources(MARKER)
        png = resources[2]["bytes"]
        self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(zlib.decompress(png[41:-16]), (b"\0" + b"\x24\x8f\xba" * 24) * 24)
        with wave.open(io.BytesIO(resources[3]["bytes"]), "rb") as audio:
            frames = 8000 * SAMPLE_AUDIO_DURATION_SECONDS
            self.assertEqual((audio.getnchannels(), audio.getsampwidth(), audio.getframerate(), audio.getnframes()),
                             (1, 2, 8000, frames))
            self.assertEqual(audio.readframes(frames), b"\0\0" * frames)
        contents = sample_contents(MARKER)
        self.assertEqual(base64.b64decode(contents[3]["data"]), png)
        self.assertEqual(base64.b64decode(contents[4]["data"]), resources[3]["bytes"])

    def test_actual_stdio_protocol_returns_original_bodies_once(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "u20-release").touch()
            payload = "\n".join(json.dumps(request) for request in [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize"},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
                {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                    "name": "read_sample_label", "arguments": {"sample": MARKER},
                }},
            ]) + "\n"
            process = subprocess.run(
                [sys.executable, str(Path(__file__).with_name("mcp_binding_fixture.py")), str(root), MARKER],
                input=payload, capture_output=True, text=True, timeout=10, check=True,
            )
            replies = [json.loads(line) for line in process.stdout.splitlines()]
            self.assertEqual([row["id"] for row in replies], [1, 2, 3])
            self.assertEqual(replies[2]["result"]["content"], sample_contents(MARKER))
            calls = [json.loads(line) for line in (root / "u20-calls.jsonl").read_text().splitlines()]
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0]["sample"], MARKER)
            self.assertEqual(process.stderr, "")


class McpModelWireOracleTests(unittest.TestCase):
    def evidence(self):
        resources = sample_resources(MARKER)
        media = {}
        for key, mime in [("imageInputs", "image/png"), ("audioInputs", "audio/wav")]:
            original, = [item for item in resources if item["mime"] == mime]
            media[key] = [{
                "sha256": hashlib.sha256(original["bytes"]).hexdigest(),
                "byteSize": len(original["bytes"]), "precedingToolCallIds": ["original-call"],
            }]
        return resources, [{"imageInputs": [], "audioInputs": []}, media]

    def test_supported_model_consumes_original_bytes_after_the_original_call(self):
        resources, requests = self.evidence()
        assert_original_model_media(requests, resources, "original-call", media_input=True)

    def test_changed_duplicate_missing_and_foreign_media_fail(self):
        for key in ["imageInputs", "audioInputs"]:
            for field, value in [
                ("sha256", "0" * 64), ("byteSize", 1), ("precedingToolCallIds", ["foreign-call"]),
            ]:
                resources, requests = self.evidence()
                requests[1][key][0][field] = value
                with self.assertRaises(ValueError, msg=f"{key}/{field}"):
                    assert_original_model_media(requests, resources, "original-call", media_input=True)
            for count in [0, 2]:
                resources, requests = self.evidence()
                requests[1][key] *= count
                with self.assertRaises(ValueError):
                    assert_original_model_media(requests, resources, "original-call", media_input=True)

    def test_unsupported_model_excludes_media_from_every_actual_request(self):
        resources, requests = self.evidence()
        for key in ["imageInputs", "audioInputs"]:
            leaked = {key: requests[1][key], "stream": False, "followUpRequest": True}
            with self.assertRaises(ValueError):
                assert_original_model_media([requests[0], leaked], resources, "original-call", media_input=False)
        assert_original_model_media([requests[0]], resources, "original-call", media_input=False)

    def test_absent_provider_requests_cannot_prove_exclusion(self):
        for media_input in [True, False]:
            with self.assertRaises(ValueError):
                assert_original_model_media([], sample_resources(MARKER), "original-call", media_input=media_input)
