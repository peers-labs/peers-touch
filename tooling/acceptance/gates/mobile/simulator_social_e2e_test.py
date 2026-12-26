from __future__ import annotations

import ast
import copy
import contextlib
import dataclasses
import hashlib
import json
import inspect
import signal
import subprocess
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, call, patch
from tooling.acceptance.gates.mobile.draft_restore import DraftRestoration

from tooling.acceptance.core import (
    ArtifactRef,
    DriverError,
    GateError,
    SuiteRuntimeAction,
    SuiteRuntimeLedger,
)
from tooling.acceptance.gates.mobile.simulator_social_e2e import (
    ENVIRONMENT_ID,
    IOS_SOCIAL_ENVIRONMENT_ID,
    IOS_SOCIAL_PARITY_SCENARIOS,
    IOS_SOCIAL_RUNTIME_REUSE,
    RECOVERY_RELAUNCH_ACTIONS,
    SCENARIO_GATES,
    SimulatorSocialGate,
)
from tooling.acceptance.core.proof import assertions_pass
from tooling.acceptance.gates.mobile.simulator_e2e import SimulatorGateBlocked
from tooling.acceptance.gates.mobile.messaging_journey import MobileMessagingJourney, MessagingActor
from tooling.acceptance.provisioners.mobile_simulator import (
    MobileSocialIOSSimulatorProvisioner,
)


class Artifacts:
    run_id = "20260904T120000000000Z-" + ("1" * 32)

    class Store:
        workspace_id = "a" * 16

    store = Store()

    def __init__(self) -> None:
        self.completed: dict[str, object] = {}
        self.writes: list[tuple[str, object, str | None]] = []

    def __enter__(self) -> "Artifacts":
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def write_json(
        self,
        path: str,
        value: object,
        *,
        role: str | None = None,
    ) -> None:
        self.writes.append((path, value, role))

    def complete(self, **values: object) -> None:
        self.completed = values


class SimulatorSocialGateTests(unittest.TestCase):
    def test_recovery_media_fixture_removes_only_previous_run_sources(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        current = [
            {"id": "current-txt", "filename": "recovery-aaaaaaaaaaaa.txt", "state": "ready"},
            {"id": "current-wav", "filename": "recovery-aaaaaaaaaaaa.wav", "state": "ready"},
        ]
        previous = {"id": "old-stage", "filename": "recovery-bbbbbbbbbbbb.wav", "state": "ready"}
        session = Mock()
        session.execute_script.side_effect = [
            {"text": "retained", "stages": [previous, *current]},
            {"text": "retained", "stages": current},
        ]
        other_draft = {"targetId": "other-conversation", "payloadSha256": "untouched"}
        session.call_action.side_effect = [[other_draft], [other_draft]]
        gate._click_ui = Mock()
        result = gate._clear_previous_recovery_media(
            session, "conversation", [{"filename": row["filename"]} for row in current],
        )
        gate._click_ui.assert_called_once_with(
            session, '[data-action-id="chat.attachment.remove.old-stage"]',
            "Remove exact abandoned Recovery fixture",
        )
        self.assertEqual(result["removedPreviousStageCount"], 1)
        self.assertEqual(result["retainedStageCount"], 2)
        self.assertTrue(result["unrelatedDraftsRetained"])

    def test_recovery_media_fixture_rejects_foreign_or_in_flight_stages_before_removal(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        current = {"id": "current", "filename": "recovery-aaaaaaaaaaaa.wav", "state": "ready"}
        for previous in (
            {"id": "foreign", "filename": "my-file.wav", "state": "ready"},
            {"id": "old", "filename": "recovery-bbbbbbbbbbbb.wav", "state": "uploading"},
            {"id": 'bad"]', "filename": "recovery-bbbbbbbbbbbb.wav", "state": "ready"},
        ):
            with self.subTest(previous=previous):
                session = Mock()
                session.execute_script.return_value = {"text": "retained", "stages": [current, previous]}
                gate._click_ui = Mock()
                with self.assertRaisesRegex(GateError, "unrelated or active attachment"):
                    gate._clear_previous_recovery_media(session, "conversation", [{"filename": current["filename"]}])
                gate._click_ui.assert_not_called()
                session.call_action.assert_not_called()

    def test_recovery_media_fixture_rejects_cleanup_that_changes_another_draft(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        current = {"id": "current", "filename": "recovery-aaaaaaaaaaaa.wav", "state": "ready"}
        previous = {"id": "old", "filename": "recovery-bbbbbbbbbbbb.wav", "state": "ready"}
        session = Mock()
        session.execute_script.side_effect = [
            {"text": "retained", "stages": [previous, current]},
            {"text": "retained", "stages": [current]},
        ]
        session.call_action.side_effect = [
            [{"targetId": "other", "payloadSha256": "original"}],
            [{"targetId": "other", "payloadSha256": "changed"}],
        ]
        gate._click_ui = Mock()
        with self.assertRaisesRegex(GateError, "unrelated durable draft"):
            gate._clear_previous_recovery_media(session, "conversation", [{"filename": current["filename"]}])

    def test_failed_audio_metadata_remains_failed_with_bounded_diagnostics(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session = Mock()
        session.execute_script.return_value = {
            "ready": False, "readyCount": 2,
            "filenames": ["private-name.txt", "private-name.wav"],
            "draftStates": ["ready", "ready"], "audioPresent": True,
            "audioReadyState": 0, "audioNetworkState": 3, "audioErrorCode": 4,
        }
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
            side_effect=[0, 0, 31],
        ), patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            with self.assertRaises(GateError) as caught:
                gate._wait_for_composer_media(session, [])
        self.assertIn("did not converge", str(caught.exception))
        self.assertIn('"audioErrorCode": 4', str(caught.exception))
        self.assertIn('"draftStates": ["ready", "ready"]', str(caught.exception))
        self.assertNotIn("private-name", str(caught.exception))
        self.assertEqual(session.execute_script.call_count, 1)

    def test_loaded_audio_retains_the_original_media_result(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session = Mock()
        session.execute_script.return_value = {
            "ready": True, "readyCount": 2, "filenames": ["draft.txt", "draft.wav"],
            "draftStates": ["ready", "ready"], "audioPresent": True,
            "audioReadyState": 1, "audioNetworkState": 1, "audioErrorCode": None,
        }
        self.assertEqual(gate._wait_for_composer_media(session, []), {
            "readyCount": 2, "filenames": ["draft.txt", "draft.wav"],
            "audioMetadataLoaded": True,
        })

    def _received_media_session(self, **overrides: object) -> tuple[Mock, dict[str, object]]:
        state = {
            "mounted": False, "inViewport": False, "latestClicks": 0, "scrolls": 0,
            "hidden": False, "inert": False, "invisible": False,
            "viewportCount": 1, "rowCount": 1, "controlCount": 2,
            "surface": "messages:friend:conversation:", "rowId": "received-message",
            "rowText": "actual-recording", "windowCount": 1,
            **overrides,
        }
        session = Mock()
        session.call_action.side_effect = lambda action: (
            {"messages": {"conversation": [{
                "messageId": "received-message", "plaintext": "actual-recording",
                "attachments": [{"attachmentId": "recorded-attachment"}],
            }]}} if action == "messaging.projection.read" else None
        )

        def execute(script: str, *args: object) -> object:
            completed = subprocess.run(
                ["node", "-e", """
const input = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const s = input.state;
const rect = (top, bottom) => ({left: 0, right: 300, top, bottom,
  width: 300, height: bottom - top});
const base = {
  closest: () => s.hidden || s.inert ? {} : null,
  getClientRects: () => [{}],
  getAttribute: () => null,
};
const row = {...base,
  getAttribute: name => name === 'data-message-ulid' ? s.rowId : null,
  querySelector: selector => selector === '.message-text' ? {textContent: s.rowText} : null,
  getBoundingClientRect: () => s.inViewport ? rect(100, 200) : rect(700, 800),
  scrollIntoView: () => {s.scrolls++; s.inViewport = true;},
};
const controls = Array.from({length: s.controlCount}, (_, index) => ({...base,
  disabled: s.disabled ?? false,
  scrollIntoView: () => {},
  click: () => {
    if (index === 1) {s.latestClicks++; s.mounted = true;}
  },
}));
const window = {...base,
  getAttribute: name => name === 'data-window-surface' ? s.surface : null,
  querySelectorAll: selector => selector.includes('data-message-ulid')
    ? (s.mounted && (selector === '[data-message-ulid]' || selector.includes(s.rowId))
      ? Array(s.rowCount).fill(row) : [])
    : selector.includes('bounded-list-controls') ? controls : [],
};
const viewport = {...base,
  getBoundingClientRect: () => rect(0, 500),
  querySelectorAll: selector => selector.includes('data-window-surface') ? Array(s.windowCount).fill(window) : [],
};
global.document = {querySelectorAll: () => Array(s.viewportCount).fill(viewport)};
global.getComputedStyle = () => ({visibility: s.invisible ? 'hidden' : 'visible'});
global.CSS = {escape: value => value};
const result = new Function(input.script)(...input.args);
process.stdout.write(JSON.stringify({result: result ?? null, state: s}));
"""],
                input=json.dumps({"script": script, "args": args, "state": state}),
                text=True, capture_output=True, check=True, timeout=10,
            )
            output = json.loads(completed.stdout)
            state.update(output["state"])
            return output["result"]

        session.execute_script.side_effect = execute
        return session, state

    @staticmethod
    def _bounded_media_wait(probe: object, label: str) -> object:
        for _ in range(4):
            result = probe()
            if result is not None:
                return result
        raise GateError(f"{label} did not converge")

    def test_received_media_navigates_latest_and_reveals_exact_delivered_row(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session, state = self._received_media_session()
        with patch.object(gate, "_wait_for_value", side_effect=self._bounded_media_wait):
            message = gate._wait_received_media_message(
                session, "conversation", "actual-recording",
            )
        self.assertEqual(message["messageId"], "received-message")
        self.assertEqual(state["latestClicks"], 1)
        self.assertEqual(state["scrolls"], 1)
        self.assertTrue(state["inViewport"])

    def test_received_media_refuses_hidden_ambiguous_and_foreign_rows(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        for override in (
            {"hidden": True}, {"inert": True}, {"invisible": True},
            {"viewportCount": 2}, {"rowCount": 2, "mounted": True},
            {"surface": "messages:friend:other-conversation:"},
            {"surface": "messages:friend:conversation:foreign-thread"},
            {"rowId": "foreign-message", "mounted": True, "controlCount": 0},
            {"controlCount": 3}, {"disabled": True},
        ):
            with self.subTest(override=override):
                session, state = self._received_media_session(**override)
                with patch.object(gate, "_wait_for_value", side_effect=self._bounded_media_wait):
                    with self.assertRaises(GateError):
                        gate._wait_received_media_message(
                            session, "conversation", "actual-recording",
                        )
                self.assertEqual(state["latestClicks"], 0)
                self.assertEqual(state["scrolls"], 0)

    def test_received_media_already_visible_needs_no_navigation(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session, state = self._received_media_session(mounted=True, inViewport=True)
        with patch.object(gate, "_wait_for_value", side_effect=self._bounded_media_wait):
            gate._wait_received_media_message(session, "conversation", "actual-recording")
        self.assertEqual(state["latestClicks"], 0)
        self.assertEqual(state["scrolls"], 0)

    def test_text_reveal_uses_latest_then_exact_row_in_the_active_viewport(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        for surface in ("messages:friend:conversation:", "messages:group:conversation:"):
            for selector in ({"text": "native-text"}, {"message_id": "received-message"}):
                with self.subTest(surface=surface, selector=selector):
                    session, state = self._received_media_session(
                        surface=surface, rowText="native-text",
                    )
                    observed = self._bounded_media_wait(
                        lambda: gate._reveal_chat_message(session, "conversation", **selector),
                        "Visible native text",
                    )
                    self.assertEqual(observed, {"messageId": "received-message"})
                    self.assertEqual(state["latestClicks"], 1)
                    self.assertEqual(state["scrolls"], 1)
                    session.call_action.assert_not_called()

    def test_text_reveal_refuses_hidden_foreign_thread_and_duplicate_matches(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        for override in (
            {"hidden": True}, {"inert": True}, {"invisible": True},
            {"viewportCount": 2}, {"windowCount": 2},
            {"surface": "messages:friend:other-conversation:"},
            {"surface": "messages:group:conversation:thread"},
            {"mounted": True, "rowCount": 2},
            {"mounted": True, "rowText": "another-text", "controlCount": 0},
            {"controlCount": 3}, {"disabled": True},
        ):
            with self.subTest(override=override):
                session, state = self._received_media_session(**override)
                with self.assertRaises(GateError):
                    self._bounded_media_wait(
                        lambda: gate._reveal_chat_message(
                            session, "conversation", text="actual-recording",
                        ),
                        "Exact native text",
                    )
                self.assertEqual(state["latestClicks"], 0)
                self.assertEqual(state["scrolls"], 0)
                session.call_action.assert_not_called()

    def test_chat_reveal_requires_one_selector_before_any_ui_action(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session = Mock()
        for selector in ({}, {"text": "text", "message_id": "id"}, {"text": ""}):
            with self.subTest(selector=selector), self.assertRaises(GateError):
                gate._reveal_chat_message(session, "conversation", **selector)
        session.execute_script.assert_not_called()

    @staticmethod
    def _visible_dom_session(nodes: list[dict[str, object]]) -> Mock:
        session = Mock()

        def execute(script: str, *args: object) -> object:
            completed = subprocess.run(
                ["node", "-e", """
const input = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const nodes = input.nodes.map(value => ({
  ...value,
  isConnected: true,
  tagName: 'DIV',
  closest: () => value.hidden || value.inert ? {} : null,
  getClientRects: () => value.noRects ? [] : [{}],
  getBoundingClientRect: () => ({left:20, right:100, top:20, bottom:60}),
  contains: hit => hit.value === value,
  getAttribute: name => value.attributes?.[name] ?? null,
  querySelector: selector => selector === 'audio' ? value.audio ?? null : null,
  querySelectorAll: () => value.composerReady ? [{
    closest: () => null, getClientRects: () => [{}],
  }] : [],
}));
global.document = {
  visibilityState: 'visible',
  elementFromPoint: () => ({value: input.nodes.find(n => !n.hidden && !n.inert && !n.noRects && !n.invisible)}),
  querySelector: () => nodes[0] ?? null,
   querySelectorAll: selector => selector.includes('data-navigation-frame=')
     ? nodes.filter(n => selector.includes(n.attributes?.['data-navigation-frame']))
     : selector.includes('aria-modal') ? [] : nodes,
};
global.window = global; global.innerWidth = 640; global.innerHeight = 480; global.devicePixelRatio = 1;
global.CSS = {escape: value => value};
global.getComputedStyle = node => ({
  visibility: node.invisible ? 'hidden' : 'visible',
});
const result = new Function(input.script)(...input.args);
process.stdout.write(JSON.stringify(result ?? null));
"""],
                input=json.dumps({"nodes": nodes, "script": script, "args": args}),
                text=True, capture_output=True, check=True, timeout=10,
            )
            return json.loads(completed.stdout)

        session.execute_script.side_effect = execute
        return session

    def test_media_readiness_ignores_an_unrelated_retained_audio_draft(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        sources = [
            {"filename": "current.txt", "mimeType": "text/plain"},
            {"filename": "current.wav", "mimeType": "audio/wav"},
        ]
        session = self._visible_dom_session([
            {"attributes": {"data-attachment-filename": "previous.wav",
                            "data-attachment-draft-state": "ready"},
             "audio": {"readyState": 0, "networkState": 2}},
            {"attributes": {"data-attachment-filename": "current.txt",
                            "data-attachment-draft-state": "ready"}},
            {"attributes": {"data-attachment-filename": "current.wav",
                            "data-attachment-draft-state": "ready"},
             "audio": {"readyState": 1, "networkState": 1}},
        ])
        self.assertEqual(gate._wait_for_composer_media(session, sources), {
            "readyCount": 2, "filenames": ["current.txt", "current.wav"],
            "audioMetadataLoaded": True,
        })

    def test_unrelated_playable_audio_cannot_mask_a_failed_requested_preview(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session = self._visible_dom_session([
            {"attributes": {"data-attachment-filename": "previous.wav",
                            "data-attachment-draft-state": "ready"},
             "audio": {"readyState": 1, "networkState": 1}},
            {"attributes": {"data-attachment-filename": "current.wav",
                            "data-attachment-draft-state": "ready"},
             "audio": {"readyState": 0, "networkState": 3, "error": {"code": 4}}},
        ])
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
            side_effect=[0, 0, 31],
        ), patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            with self.assertRaises(GateError) as caught:
                gate._wait_for_composer_media(session, [
                    {"filename": "current.wav", "mimeType": "audio/wav"},
                ])
        self.assertIn('"audioErrorCode": 4', str(caught.exception))

    def test_a_missing_requested_audio_element_remains_failed(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session = self._visible_dom_session([
            {"attributes": {"data-attachment-filename": "previous.wav",
                            "data-attachment-draft-state": "ready"},
             "audio": {"readyState": 1, "networkState": 1}},
            {"attributes": {"data-attachment-filename": "current.wav",
                            "data-attachment-draft-state": "ready"}},
        ])
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
            side_effect=[0, 0, 31],
        ), patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            with self.assertRaises(GateError) as caught:
                gate._wait_for_composer_media(session, [
                    {"filename": "current.wav", "mimeType": "audio/wav"},
                ])
        self.assertIn('"audioPresent": false', str(caught.exception))

    @staticmethod
    def _recovery_audio_tree(*, fixture_controls: int = 1) -> str:
        other = (
            '<Other type="XCUIElementTypeOther" name="previous.wav, 1 second">'
            '<Button type="XCUIElementTypeButton" name="Play" visible="true" enabled="true"/>'
            '</Other>'
        )
        fixture = (
            '<Other type="XCUIElementTypeOther" name="recovery-aaaaaaaaaaaa.wav, 0 seconds">'
            '<Other type="XCUIElementTypeOther"><Other type="XCUIElementTypeOther" name="AudioControls">'
            + ('<Button type="XCUIElementTypeButton" name="Play" visible="true" enabled="true" width="27" height="47"/>'
               * fixture_controls)
            + '</Other></Other></Other>'
        )
        return '<Application type="XCUIElementTypeApplication">' + other + fixture + '</Application>'

    def test_recovery_native_play_selects_only_the_exact_fixture_descendant(self) -> None:
        selector, point = SimulatorSocialGate._recovery_audio_play_target(
            self._recovery_audio_tree(), "recovery-aaaaaaaaaaaa.wav",
        )
        self.assertIn('name BEGINSWITH "recovery-aaaaaaaaaaaa.wav,"', selector)
        self.assertIn('/**/XCUIElementTypeButton', selector)
        self.assertNotIn("previous.wav", selector)
        self.assertEqual(point, {"x": 13.5, "y": 23.5})

    def test_recovery_native_play_rejects_missing_duplicate_and_unavailable_controls(self) -> None:
        for markup in (
            self._recovery_audio_tree(fixture_controls=0),
            self._recovery_audio_tree(fixture_controls=2),
            self._recovery_audio_tree().replace('visible="true"', 'visible="false"'),
            self._recovery_audio_tree().replace('enabled="true"', 'enabled="false"'),
            self._recovery_audio_tree().replace("aaaaaaaaaaaa", "bbbbbbbbbbbb"),
            self._recovery_audio_tree().replace('width="27"', 'width="nan"'),
            self._recovery_audio_tree().replace('height="47"', 'height="0"'),
            self._recovery_audio_tree().replace('width="27"', 'width="missing"'),
            "<broken",
            "<Other/>",
        ):
            with self.subTest(markup=markup):
                with self.assertRaises(GateError):
                    SimulatorSocialGate._recovery_audio_play_target(
                        markup, "recovery-aaaaaaaaaaaa.wav",
                    )
        with self.assertRaises(GateError):
            SimulatorSocialGate._recovery_audio_play_target(
                self._recovery_audio_tree(), 'recovery-"injected".wav',
            )

    def test_recovery_native_play_precedes_metadata_and_requires_actual_progress(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        before = {
            "matchCounts": [1, 1], "stagesReady": True, "stageId": "audio-stage",
            "audioPresent": True, "errorCode": None, "readyState": 0,
            "currentTimeSeconds": 0, "durationSeconds": None,
        }
        after = dict(before, readyState=4, currentTimeSeconds=0.3, durationSeconds=1)
        session = Mock()
        session.get_page_source.return_value = self._recovery_audio_tree()
        session.find_element.return_value = "fixture-play"
        events = []
        played = False

        def execute(script, *args):
            nonlocal played
            if script == "mobile: tap":
                self.assertEqual(args, ({"elementId": "fixture-play", "x": 13.5, "y": 23.5},))
                played = True
                events.append("native-play")
                return None
            events.append("observe")
            return after if played else before

        session.execute_script.side_effect = execute
        result = gate._play_recovery_audio_preview(session, [
            {"filename": "recovery-aaaaaaaaaaaa.txt", "mimeType": "text/plain"},
            {"filename": "recovery-aaaaaaaaaaaa.wav", "mimeType": "audio/wav"},
        ])
        self.assertEqual(events, ["observe", "native-play", "observe"])
        self.assertTrue(result["nativeControlUsed"])
        self.assertTrue(result["playbackAdvanced"])
        session.click_element.assert_not_called()
        session.switch_to_native.assert_called_once()
        session.switch_to_app_webview.assert_called_once()

    def test_recovery_native_play_failure_restores_webview_context(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        session = Mock()
        session.execute_script.return_value = {
            "matchCounts": [1], "stagesReady": True, "stageId": "audio-stage",
            "audioPresent": True, "errorCode": None, "currentTimeSeconds": 0,
        }
        session.get_page_source.return_value = self._recovery_audio_tree()
        observation = session.execute_script.return_value
        session.execute_script.side_effect = lambda script, *_: (
            self._raise_native_tap_error() if script == "mobile: tap" else observation
        )
        with self.assertRaises(DriverError):
            gate._play_recovery_audio_preview(session, [
                {"filename": "recovery-aaaaaaaaaaaa.wav", "mimeType": "audio/wav"},
            ])
        session.switch_to_app_webview.assert_called_once()

    @staticmethod
    def _raise_native_tap_error():
        raise DriverError("native playback tap failed")

    def test_recovery_native_play_cannot_pass_bad_metadata_stalled_or_changed_audio(self) -> None:
        sources = [{"filename": "recovery-aaaaaaaaaaaa.wav", "mimeType": "audio/wav"}]
        before = {
            "matchCounts": [1], "stagesReady": True, "stageId": "audio-stage",
            "audioPresent": True, "errorCode": None, "readyState": 0,
            "currentTimeSeconds": 0, "durationSeconds": None,
        }
        for change in (
            {"errorCode": 4}, {"stageId": "other-stage"},
            {"readyState": 0}, {"currentTimeSeconds": 0},
            {"durationSeconds": None}, {"audioPresent": False},
            {"stagesReady": False}, {"matchCounts": [2]},
        ):
            with self.subTest(change=change):
                gate = object.__new__(SimulatorSocialGate)
                session = Mock()
                session.get_page_source.return_value = self._recovery_audio_tree()
                observations = iter([
                    before, {**before, "readyState": 4, "currentTimeSeconds": 0.3,
                             "durationSeconds": 1, **change},
                ])
                session.execute_script.side_effect = lambda script, *_: (
                    None if script == "mobile: tap" else next(observations)
                )
                with patch(
                    "tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
                    side_effect=[0, 0, 0, 0, 31],
                ), patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
                    with self.assertRaises(GateError):
                        gate._play_recovery_audio_preview(session, sources)

    def test_recovery_native_play_never_clicks_for_missing_hidden_or_duplicate_fixture(self) -> None:
        sources = [{"filename": "recovery-aaaaaaaaaaaa.wav", "mimeType": "audio/wav"}]
        node = {
            "attributes": {"data-attachment-filename": sources[0]["filename"],
                           "data-attachment-draft-id": "fixture",
                           "data-attachment-draft-state": "ready"},
            "audio": {"readyState": 0, "currentTime": 0},
        }
        for nodes in (
            [], [dict(node, hidden=True)], [dict(node, inert=True)],
            [dict(node, noRects=True)], [node, node],
            [{**node, "audio": None}],
        ):
            with self.subTest(nodes=nodes):
                gate = object.__new__(SimulatorSocialGate)
                session = self._visible_dom_session(nodes)
                with patch(
                    "tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
                    side_effect=[0, 0, 31],
                ), patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
                    with self.assertRaises(GateError):
                        gate._play_recovery_audio_preview(session, sources)
                session.switch_to_native.assert_not_called()
                session.click_element.assert_not_called()

    def test_every_recovery_restart_preview_uses_original_native_playback_owner(self) -> None:
        tree = ast.parse(inspect.getsource(SimulatorSocialGate))
        calls = [
            node for node in ast.walk(tree) if isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "_wait_for_composer_media"
        ]
        self.assertEqual(len(calls), 3)
        for call in calls:
            self.assertTrue(any(
                kw.arg == "play_preview" and isinstance(kw.value, ast.Constant)
                and kw.value.value is True for kw in call.keywords
            ))

    def test_recovery_restores_and_checks_durable_drafts_before_native_play(self) -> None:
        tree = ast.parse(inspect.getsource(SimulatorSocialGate))
        journey = next(
            node for node in ast.walk(tree) if isinstance(node, ast.FunctionDef)
            and node.name == "_run_recovery_journey"
        )
        first = next(i for i, node in enumerate(journey.body) if (
            isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id == "forced_restart_snapshot"
                    for target in node.targets)
        ))
        last = next(i for i, node in enumerate(journey.body) if (
            isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id == "forced_restart_media"
                    for target in node.targets)
        ))
        self.assertGreater(last, first)
        block = ast.Module(body=journey.body[first:last + 1], type_ignores=[])
        gate = object.__new__(SimulatorSocialGate)
        session = Mock()
        snapshot = {"drafts": ["chat", "moment"]}
        events = []
        gate._wait_for_reliability_snapshot = Mock(
            side_effect=lambda *_: (events.append("read-durable-drafts"), snapshot)[1],
        )
        check_drafts = Mock(side_effect=lambda *_: events.append("check-identities"))
        gate._draft_restoration = Mock()
        gate._draft_restoration.return_value.restore.side_effect = lambda *_: events.append("restore-and-close")
        gate._wait_for_composer_media = Mock(side_effect=lambda *_args, **_kw: events.append("native-play"))
        exec(compile(block, "<original-recovery-restart>", "exec"), {
            "self": gate, "sender_session": session, "chat_draft": "chat",
            "moment_draft": "moment", "media_sources": [],
            "require_retained_drafts": check_drafts,
        })
        self.assertEqual(events, [
            "read-durable-drafts", "check-identities", "restore-and-close", "native-play",
        ])
        check_drafts.assert_called_once_with(snapshot, ("chat", "moment"))
        gate._draft_restoration.assert_called_once_with(session)
        gate._draft_restoration.return_value.restore.assert_called_once_with(("chat", "moment"))

    def test_ui_readback_uses_visible_retained_frame(self) -> None:
        for excluded in ("hidden", "inert", "noRects", "invisible"):
            with self.subTest(excluded=excluded):
                session = self._visible_dom_session([
                    {excluded: True, "attributes": {"data-feed-scope": "home"}},
                    {"attributes": {"data-feed-scope": "explore"}},
                ])
                self.assertEqual(SimulatorSocialGate._wait_ui_attribute_value(
                    session, "page", "data-feed-scope", "Visible scope",
                ), "explore")
                SimulatorSocialGate._wait_ui_attribute(
                    session, "page", "data-feed-scope", "explore", "Explore scope",
                )

    def test_text_and_receiver_post_readback_exclude_hidden_frames(self) -> None:
        session = self._visible_dom_session([
            {"hidden": True, "textContent": "hidden retained post",
             "attributes": {"data-post-id": "42"}},
            {"textContent": "visible received post", "attributes": {
                "data-post-id": "42", "data-moment-content-kind": "public",
            }},
        ])
        SimulatorSocialGate._wait_ui_text(session, "card", "visible", "Visible text")
        observed = SimulatorSocialGate._wait_post_visible(session, "42", "visible")
        self.assertEqual(observed["contentKind"], "public")
        self.assertTrue(observed["textVisible"])

    def test_hidden_post_cannot_supply_receiver_visible_proof(self) -> None:
        session = self._visible_dom_session([{
            "hidden": True, "textContent": "expected post",
            "attributes": {"data-post-id": "42"},
        }])

        def check_once(read: object, label: str) -> object:
            value = read()
            if value is None:
                raise GateError(f"{label} did not converge")
            return value

        with patch.object(SimulatorSocialGate, "_wait_for_value", side_effect=check_once):
            with self.assertRaisesRegex(GateError, "did not converge"):
                SimulatorSocialGate._wait_post_visible(session, "42", "expected")

    def test_search_selects_bound_federation_before_submitting(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        session = Mock()
        receiver = self._actor("sim-ios-peer", "bob")
        selected = False

        def select_radio(
            _session: object,
            control_selector: str,
            selector: str,
            enabled_selector: str,
            _label: str,
        ) -> int:
            nonlocal selected
            self.assertIn("label.pt-check-label:has(", control_selector)
            self.assertIn(f'value="{receiver.federation_id}"', selector)
            self.assertIn(
                '[data-action-id="social-search-run"]',
                enabled_selector,
            )
            selected = True
            return 7

        def click(_session: object, selector: str, _label: str) -> None:
            if 'data-action-id="social-search-run"' in selector:
                self.assertTrue(selected, "search cannot submit without a Federation")

        def set_value(
            _session: object,
            selector: str,
            value: str,
            _label: str,
        ) -> None:
            if "social-search-input" in selector:
                self.assertEqual(value, receiver.role)

        with (
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_set_ui_value", side_effect=set_value),
            patch.object(gate, "_select_radio", side_effect=select_radio),
            patch.object(gate, "_click_ui", side_effect=click),
        ):
            result = gate._run_ios_search_profile(session, receiver)
        self.assertTrue(selected)
        self.assertEqual(result["receiverAssertion"], f"profile-visible:{receiver.ptid}")

    def test_select_radio_operates_visible_control_and_waits_for_checked(self) -> None:
        session = Mock()
        session.execute_script.side_effect = [None, {"index": 3}]

        index = SimulatorSocialGate._select_radio(
            session,
            'label.pt-check-label:has(input[value="federation-1"])',
            'input[type="radio"][value="federation-1"]',
            ".search-submit",
            "Federation",
        )

        self.assertEqual(session.execute_script.call_count, 2)
        script = session.execute_script.call_args_list[0].args[0]
        self.assertIn("input.click()", script)
        self.assertIn("input.checked !== true", script)
        self.assertIn(
            "getAttribute('aria-disabled') === 'true'",
            script,
        )
        self.assertEqual(index, 3)

    def test_select_option_opens_current_root_control(self) -> None:
        session = Mock()
        # First poll opens the trigger, second poll selects the option.
        session.execute_script.side_effect = [None, True]
        gate = SimulatorSocialGate("ios-social-parity")

        gate._select_option(
            session,
            '[data-acceptance-id="picker"] .pt-select',
            3,
            "Federation",
        )

        self.assertEqual(session.execute_script.call_count, 2)
        first = session.execute_script.call_args_list[0]
        self.assertEqual(
            first.args[1],
            '[data-acceptance-id="picker"] .pt-select',
        )
        self.assertEqual(first.args[2], 3)
        self.assertIn(".pt-select-trigger", first.args[0])
        session.find_element.assert_not_called()
        session.click_element.assert_not_called()

    def test_post_action_uses_webdriver_element_click(self) -> None:
        session = Mock()
        session.find_element.return_value = "post-action"

        SimulatorSocialGate._click_ui_for_post(
            session,
            "01M59ASBXMEH91RATX66HFYMEZ",
            "social-open-comments",
            "Moment thread",
        )

        session.find_element.assert_called_once_with(
            "css selector",
            (
                '[data-acceptance-id="social-moment-card"]'
                '[data-post-id="01M59ASBXMEH91RATX66HFYMEZ"] '
                '[data-acceptance-id="social-open-comments"]'
            ),
        )
        session.click_element.assert_called_once_with("post-action")
        session.execute_script.assert_not_called()

    def test_ios_reuses_the_open_product_reaction_picker(self) -> None:
        source = inspect.getsource(
            SimulatorSocialGate._run_ios_thread_reaction
        )

        self.assertLess(
            IOS_SOCIAL_PARITY_SCENARIOS.index("rc01-thread-reaction"),
            IOS_SOCIAL_PARITY_SCENARIOS.index("rc01-circles-publish"),
        )
        self.assertEqual(source.count('"social-reaction-trigger"'), 2)
        self.assertIn('state.get("privatePostId")', source)
        self.assertIn('"moments.comment"', source)
        self.assertIn("social-reaction-pick-", source)
        self.assertIn("range(1, 17)", source)
        self.assertNotIn("moments.private.comment.submit", source)
        self.assertNotIn("social-reaction-choice", source)

    def test_ios_reaction_waits_for_motion_selection_and_dismissal(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        session = Mock()
        peer = Mock()
        motion_reads = 0
        selection_reads = 0
        dismissal_requested = False
        dismissal_reads = 0

        def observe(script: str, *args: object) -> object:
            nonlocal motion_reads, selection_reads, dismissal_reads
            if "DOMMatrixReadOnly" in script:
                motion_reads += 1
                return motion_reads >= 3
            if "const boxes = cells.map" in script:
                self.assertEqual(motion_reads, 3, "Geometry sampled during motion")
                return {
                    "count": 16,
                    "columns": 4,
                    "borderedAncestors": 1,
                    "boxes": [{"width": 44, "height": 44, "radius": "8px"}] * 16,
                    "panel": {"left": 180, "right": 398, "top": 115, "bottom": 333},
                }
            if "escapedContent" in script:
                return {
                    "header": {"top": 59, "bottom": 111, "left": 0, "width": 402, "height": 52},
                    "scroll": {"top": 111, "bottom": 791, "left": 0, "width": 402, "height": 680},
                    "tabbar": {"top": 791, "bottom": 874, "left": 0, "width": 402, "height": 83},
                    "safeTop": 59, "escapedContent": [],
                }
            if "aria-pressed" in script:
                if args == ('[data-acceptance-id="social-reaction-pick-1"]',):
                    selection_reads += 1
                    return selection_reads >= 3
                return True
            if "=== null" in script:
                self.assertTrue(dismissal_requested, "Picker closed without its real trigger")
                self.assertEqual(args, (".sk-react-picker",))
                dismissal_reads += 1
                return dismissal_reads >= 3
            raise AssertionError(script)

        def click(_session: object, _selector: str, label: str) -> None:
            if label == "Reaction kind 2":
                self.assertEqual(selection_reads, 3, "Next reaction clicked before selection")

        def click_post(_session: object, _post: str, action: str, label: str) -> None:
            nonlocal dismissal_requested
            if label == "Close reaction picker":
                self.assertEqual(action, "social-reaction-trigger")
                dismissal_requested = True

        def begin_comments(_gate: object, _session: object) -> None:
            self.assertEqual(dismissal_reads, 3, "Comments read while the picker remains open")
            raise RuntimeError("picker closed before long comments")

        session.execute_script.side_effect = observe
        with (
            patch.object(gate, "_wait_post_visible"),
            patch.object(gate, "_click_ui_for_post", side_effect=click_post),
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_wait_ui_attribute"),
            patch.object(gate, "_set_ui_value"),
            patch.object(gate, "_click_ui", side_effect=click),
            patch.object(gate, "_wait_ui_text"),
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"),
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.open_mobile_moments_feed",
                  side_effect=begin_comments),
            self.assertRaisesRegex(RuntimeError, "picker closed before long comments"),
        ):
            gate._run_ios_thread_reaction(
                session, "journey", {"privatePostId": "post"},
                peer_session=peer, capture_client=Mock(),
            )
        self.assertEqual(motion_reads, 3)
        self.assertEqual(selection_reads, 3)
        self.assertEqual(dismissal_reads, 3)

    def test_moment_thread_diagnostic_exposes_only_structural_counts(self) -> None:
        session = Mock()
        session.execute_script.return_value = {
            "momentsPages": 1,
            "cards": 1,
            "actions": 1,
            "threads": 0,
            "rootError": "TypeError: render failed",
        }

        state = SimulatorSocialGate._moment_thread_state(
            session,
            "01M59ASBXMEH91RATX66HFYMEZ",
        )

        self.assertEqual(
            state,
            {
                "momentsPages": 1,
                "cards": 1,
                "actions": 1,
                "threads": 0,
                "rootError": "TypeError: render failed",
            },
        )
        self.assertNotIn(
            "01M59ASBXMEH91RATX66HFYMEZ",
            str(state),
        )

    def test_ui_action_stops_immediately_on_root_render_failure(self) -> None:
        session = Mock()
        session.execute_script.return_value = {"rootError": "TypeError: render failed"}
        with self.assertRaisesRegex(GateError, "stopped by Mobile root error"):
            SimulatorSocialGate._click_ui(session, '[data-action-id="remark"]', "Remark")
        session.execute_script.assert_called_once()

    def test_circle_publish_returns_to_feed_before_opening_composer(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        sender = Mock()
        sender.call_action.return_value = {"publish": []}
        pane = {"value": "feed"}

        def click(_session, selector, _label):
            if selector == '.mobile-moments-scopes [data-action-id="segment.circles"]':
                pane["value"] = "circles"
            elif selector == '.mobile-moments-scopes [data-action-id="segment.feed"]':
                pane["value"] = "feed"
            elif selector == '[data-acceptance-id="social-composer-open"]':
                self.assertEqual(pane["value"], "feed", "Composer is hidden in Audiences")
                raise RuntimeError("visible Feed composer reached")

        with (
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_set_ui_value"),
            patch.object(gate, "_select_option"),
            patch.object(gate, "_wait_ui_attribute_value", return_value="circle-42"),
            patch.object(gate, "_wait_ui_text"),
            patch.object(gate, "_click_ui", side_effect=click),
            self.assertRaisesRegex(RuntimeError, "visible Feed composer reached"),
        ):
            gate._run_ios_circles_publish(
                sender, Mock(), self._actor("sim-ios-peer", "bob"), "journey-1", {},
            )

    def test_circle_audience_selects_the_created_circle_row(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        sender_session = Mock()
        sender_session.call_action.return_value = {"publish": []}
        receiver_session = Mock()
        receiver = self._actor("sim-ios-peer", "bob")

        with (
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_set_ui_value"),
            patch.object(gate, "_select_option"),
            patch.object(
                gate,
                "_wait_ui_attribute_value",
                return_value="circle-42",
            ),
            patch.object(gate, "_wait_ui_text"),
            patch.object(
                gate,
                "_wait_ui_attribute",
                side_effect=RuntimeError("stop after circle target"),
            ),
            patch.object(gate, "_click_ui") as click,
        ):
            with self.assertRaisesRegex(RuntimeError, "stop after circle target"):
                gate._run_ios_circles_publish(
                    sender_session,
                    receiver_session,
                    receiver,
                    "journey-1",
                    {},
                )

        clicked_selectors = [call.args[1] for call in click.call_args_list]
        self.assertIn(
            (
                '[data-acceptance-id="social-audience-circle"]'
                '[data-circle-id="circle-42"]'
            ),
            clicked_selectors,
        )
        self.assertNotIn(
            '[data-acceptance-id="social-audience-target-done"]',
            clicked_selectors,
        )

    def test_private_key_fixture_confirms_and_reads_committed_inventory(self) -> None:
        session = Mock(client_id="sim-ios")
        backup = {"revisionId": "test-revision", "recoveryEpoch": 3}
        session.call_action.side_effect = [
            {**backup, "state": "pending_confirmation"},
            {**backup, "state": "ready"},
            {
                **backup,
                "endpointPrekeysAvailable": 100,
                "recoveryPrekeysAvailable": 16,
            },
        ]

        inventory = SimulatorSocialGate._prepare_private_keys(session)

        self.assertEqual(
            [item.args[0] for item in session.call_action.call_args_list],
            [
                "recovery.backup.fixture.prepare",
                "recovery.backup.fixture.prepare",
                "recovery.backup.inventory",
            ],
        )
        self.assertEqual(
            inventory,
            {
                **backup,
                "endpointPrekeysAvailable": 100,
                "recoveryPrekeysAvailable": 16,
            },
        )

    def test_private_key_fixture_rejects_mismatched_live_readback(self) -> None:
        for revision, epoch in (("other-revision", 3), ("test-revision", 2)):
            with self.subTest(revision=revision, epoch=epoch):
                session = Mock(client_id="sim-ios")
                session.call_action.side_effect = [
                    {"state": "ready", "revisionId": "test-revision", "recoveryEpoch": 3},
                    {
                        "revisionId": revision,
                        "recoveryEpoch": epoch,
                        "endpointPrekeysAvailable": 100,
                        "recoveryPrekeysAvailable": 16,
                    },
                ]
                with self.assertRaisesRegex(GateError, "does not match the committed revision"):
                    SimulatorSocialGate._prepare_private_keys(session)

    def test_identity_preparation_reuses_one_channel_for_all_actors(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        client = Mock()
        client.invoke.return_value = {"prepared": True}
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e."
            "EphemeralGateClient.from_environment",
            return_value=client,
        ) as bind:
            for client_id, role in (
                ("sim-ios", "alice"),
                ("sim-ios-peer", "bob"),
                ("sim-ios", "eve"),
            ):
                session = Mock(client_id=client_id, session_id="owned-session")
                gate._prepare_actor_identity(session, role)
        bind.assert_called_once_with()
        self.assertEqual(
            [call.args[2]["role"] for call in client.invoke.call_args_list],
            ["alice", "bob", "eve"],
        )
        client.close.assert_not_called()

    def test_capability_channel_closes_after_failed_journey_cleanup(self) -> None:
        artifacts = Artifacts()
        gate = SimulatorSocialGate("ios-social-parity")
        client = Mock()
        gate.capability_client = client
        order = []
        client.close.side_effect = lambda: order.append("channel")
        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "ArtifactSession", return_value=artifacts,
            ),
            patch.object(gate, "_load_social_manifest", return_value={}),
            patch.object(
                gate, "_run_social_journey", side_effect=GateError("journey failed"),
            ),
            patch.object(gate, "_capture_runtime_failure", return_value=[]),
            patch.object(
                gate, "_cleanup_sessions",
                side_effect=lambda _: order.append("sessions"),
            ),
        ):
            self.assertEqual(gate.execute(), 1)
        self.assertEqual(order, ["sessions", "channel"])
        client.close.assert_called_once_with()
        self.assertIsNone(gate.capability_client)
        self.assertEqual(gate.cleanup[-1]["status"], "passed")

    def test_unexpected_adapter_error_captures_failure_before_cleanup(self) -> None:
        artifacts = Artifacts()
        gate = SimulatorSocialGate("ios-social-parity")
        order = []
        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.ArtifactSession",
                return_value=artifacts,
            ),
            patch.object(gate, "_load_social_manifest", return_value={}),
            patch.object(gate, "_run_social_journey", side_effect=AttributeError("missing adapter method")),
            patch.object(gate, "_capture_runtime_failure", side_effect=lambda _: order.append("capture") or []),
            patch.object(gate, "_cleanup_sessions", side_effect=lambda _: order.append("cleanup")),
        ):
            self.assertEqual(gate.execute(), 1)
        self.assertEqual(order, ["capture", "cleanup"])
        self.assertEqual(artifacts.completed["proof_status"], "UNPROVEN")
        result = next(value for _, value, role in artifacts.writes
                      if role == "mobile-simulator-social-result")
        self.assertEqual(result["errorType"], "AttributeError")
        self.assertEqual(result["reason"], "missing adapter method")

    @staticmethod
    def _actor(client_id: str, role: str) -> MessagingActor:
        return MessagingActor(
            client_id=client_id,
            role=role,
            station_url="https://station.example.test",
            station_peer_id="station-peer",
            ptid=f"ptid:{role}",
            account_ref=f"station-account:{role}",
            federated_handle=f"@{role}@station.example.test",
            federation_id="federation-1",
        )

    def test_capture_rejects_chat_render_error_after_preserving_evidence(self) -> None:
        artifacts = Mock()
        artifact_ref = Mock()
        artifact_ref.to_dict.return_value = {"path": "captured"}
        artifacts.write_bytes.return_value = artifact_ref
        session = Mock()
        session.screenshot_bytes.return_value = b"png"
        session.get_page_source.return_value = (
            '<section data-testid="chat-render-error">'
            "Chat could not be displayed.</section>"
        )

        with self.assertRaisesRegex(
            GateError,
            "sim-ios rendered the Mobile Chat error boundary",
        ):
            SimulatorSocialGate("chat-contacts")._capture_client(
                artifacts,
                session,
                "sim-ios",
            )

        self.assertEqual(artifacts.write_bytes.call_count, 2)

    def test_failure_diagnostics_exclude_actor_and_cursor_state(self) -> None:
        artifacts = Mock()
        artifacts.write_json.return_value.to_dict.return_value = {
            "path": "failure-runtime.json",
        }
        session = Mock(client_id="sim-ios")
        session.call_action.side_effect = [
            {
                "phase": "ACTIVE",
                "generation": 3,
                "runtimes": [
                    {"id": "messaging", "status": "failed"},
                ],
                "runtimeErrors": [
                    {
                        "runtimeId": "messaging",
                        "error": "ACTOR_IDENTITY_CONTINUITY_CONFLICT",
                    },
                ],
                "activeActorPtid": "private-actor",
            },
            {
                "active": False,
                "activeSessionUlid": "private-session",
                "friendRequests": [{"senderPtid": "private-actor"}],
                "ingress": {
                    "lifecycle": "active",
                    "writeAdmissionOpen": False,
                    "streamCursor": "private-cursor",
                },
            },
            {
                "actorPtid": "private-actor",
                "publish": [
                    {
                        "draftId": "private-draft",
                        "audienceKind": "CIRCLE",
                        "state": "PUBLISH_FAILED",
                        "errorCode": "SOCIAL_20008",
                    },
                ],
                "publishStateHistory": [
                    "CHECKING_PRIVATE_READINESS",
                    "PUBLISH_FAILED",
                ],
                "report": {
                    "submissionsProcessed": 0,
                    "submissionsUnknown": 0,
                    "submissionsTerminal": 1,
                },
                "errorPresent": True,
            },
        ]
        gate = SimulatorSocialGate("ios-social-parity")
        gate.sessions.append(session)

        result = gate._capture_runtime_failure(artifacts)

        self.assertEqual(result[0]["clientId"], "sim-ios")
        value = artifacts.write_json.call_args.args[1]
        self.assertNotIn("activeActorPtid", value["lifecycle"])
        self.assertNotIn("activeSessionUlid", value["social"])
        self.assertNotIn("friendRequests", value["social"])
        self.assertNotIn("streamCursor", value["social"]["ingress"])
        self.assertNotIn("actorPtid", value["privateSocial"])
        self.assertNotIn("draftId", value["privateSocial"]["publish"][0])
        self.assertEqual(
            value["privateSocial"]["publish"][0],
            {
                "audienceKind": "CIRCLE",
                "state": "PUBLISH_FAILED",
                "errorCode": "SOCIAL_20008",
            },
        )
        self.assertEqual(
            value["lifecycle"]["runtimeErrors"][0]["error"],
            "ACTOR_IDENTITY_CONTINUITY_CONFLICT",
        )

    def test_each_client_failure_has_one_distinct_evidence_role(self) -> None:
        artifacts = Mock()
        gate = SimulatorSocialGate("ios-social-parity")
        for client_id in ("sim-ios", "sim-ios-peer"):
            session = Mock(client_id=client_id)
            session.call_action.side_effect = [
                {"phase": "ACTIVE", "runtimes": [], "runtimeErrors": []},
                {"active": False, "ingress": None},
                {
                    "publish": [],
                    "publishStateHistory": [],
                    "report": None,
                    "errorPresent": False,
                },
            ]
            gate.sessions.append(session)

        diagnostics = gate._capture_runtime_failure(artifacts)

        roles = [
            call.kwargs["role"]
            for call in artifacts.write_json.call_args_list
        ]
        self.assertEqual(len(set(roles)), 2)
        self.assertTrue(all("artifact" in item for item in diagnostics))

    def test_failure_diagnostic_error_remains_supporting_only(self) -> None:
        artifacts = Mock()
        session = Mock(client_id="sim-ios")
        session.call_action.side_effect = DriverError("session closed")
        session.get_page_source.side_effect = DriverError("native session closed")
        gate = SimulatorSocialGate("ios-social-parity")
        gate.sessions.append(session)

        self.assertEqual(
            gate._capture_runtime_failure(artifacts),
            [{
                "clientId": "sim-ios", "captureErrorType": "DriverError",
                "chatSurface": {"captureErrorType": "DriverError"},
            }],
        )
        artifacts.write_json.assert_not_called()

    def test_native_failure_preserves_surface_before_runtime_diagnostics(self) -> None:
        for scenario in ("chat", "chat-contacts", "ios-social-parity", "recovery", "recovery-ui"):
            with self.subTest(scenario=scenario):
                artifacts = Mock()
                artifacts.write_bytes.return_value.to_dict.return_value = {"path": "native-ax.xml"}
                session = Mock(client_id="sim-ios")
                session.get_page_source.return_value = "<App><Image label='photo.png'/></App>"
                session.execute_async_script.return_value = {"documentVisibility": "visible"}
                session.call_action.side_effect = DriverError("runtime snapshot unavailable")
                gate = SimulatorSocialGate(scenario)
                gate.sessions.append(session)
                captured = {"screenshot": {"path": "screenshot.png"}, "dom": {"path": "web-dom.html"}}
                with patch.object(gate, "_capture_client", return_value=captured) as capture:
                    diagnostics = gate._capture_runtime_failure(artifacts)
                capture.assert_called_once_with(artifacts, session, "sim-ios/failure")
                self.assertEqual(diagnostics[0]["captureErrorType"], "DriverError")
                self.assertEqual(diagnostics[0]["chatSurface"]["dom"], captured["dom"])
                self.assertEqual(diagnostics[0]["chatSurface"]["nativeAccessibility"], {"path": "native-ax.xml"})
                self.assertIn("/failure/native-ax.xml", artifacts.write_bytes.call_args.args[0])
                artifacts.write_json.assert_not_called()

    def test_canonical_simulator_gate_claims_declared_proof(self) -> None:
        artifacts = Artifacts()
        gate = SimulatorSocialGate("social-convergence")
        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "ArtifactSession",
                return_value=artifacts,
            ),
            patch.object(
                gate,
                "_load_social_manifest",
                return_value={"environmentId": ENVIRONMENT_ID},
            ),
            patch.object(
                gate,
                "_run_social_journey",
                return_value=gate._result_base("PASS"),
            ),
            patch.object(gate, "_cleanup_sessions"),
        ):
            exit_code = gate.execute()

        self.assertEqual(exit_code, 0)
        self.assertEqual(artifacts.completed["status"], "PASS")
        self.assertEqual(artifacts.completed["completion_status"], "DONE")
        self.assertEqual(artifacts.completed["proof_status"], "PROVEN")
        result = next(
            value
            for path, value, _role in artifacts.writes
            if path.endswith("/result.json")
        )
        self.assertEqual(
            result["artifactKind"],
            "acceptance-gate-evidence-report",
        )
        self.assertEqual(result["gateId"], gate.gate_id)
        self.assertEqual(result["phase"], "W5 Simulator Social Convergence")
        self.assertEqual(result["bom"], ["W5", "W5-OWNER"])
        self.assertEqual(result["spec"], ["MS-AG06"])
        self.assertEqual(result["gate"], gate.gate_id)
        self.assertFalse(result["physicalDeviceClaimed"])
        self.assertIn(
            "physical-device hardware behavior",
            result["unprovenScope"],
        )

    @staticmethod
    def _social_evidence(**overrides: object) -> dict[str, object]:
        ref = {"path": "captured/path", "sha256": "0" * 64}
        evidence: dict[str, object] = {
            "source_identity": {
                "commit": "a" * 40,
                "workspaceDigest": "clean",
                "canonicalWorktreeHash": "w" * 16,
            },
            "runtime_identity": {"appium": {"serverVersion": "verified"}},
            "authentication": {
                "sim-ios": {"ptid": "ptid:alice"},
                "sim-ios-peer": {"ptid": "ptid:bob"},
            },
            "actor_identity_preparation": {
                "sim-ios": {"scope": "station-peer|ptid:alice"},
                "sim-ios-peer": {"scope": "station-peer|ptid:bob"},
            },
            "captures": {
                "sim-ios": {
                    "clientId": "sim-ios",
                    "screenshot": dict(ref),
                    "dom": dict(ref),
                },
                "sim-ios-peer": {
                    "clientId": "sim-ios-peer",
                    "screenshot": dict(ref),
                    "dom": dict(ref),
                },
            },
            "journey_result": {"conversationId": "conv-1"},
        }
        evidence.update(overrides)
        return evidence

    def test_social_evidence_assertions_satisfy_core_proof_contract(self) -> None:
        gate = SimulatorSocialGate("chat-contacts")
        evidence = self._social_evidence(journey_result={
            "conversationId": "conv-1", "nativeText": self._native_chat_text(),
        })
        assertions = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"),
            source_identity=evidence["source_identity"],
            runtime_identity=evidence["runtime_identity"],
            authentication=evidence["authentication"],
            actor_identity_preparation=evidence["actor_identity_preparation"],
            captures=evidence["captures"],
            journey_result=evidence["journey_result"],
        )

        self.assertTrue(assertions_pass(assertions))
        self.assertTrue(assertions)
        self.assertEqual(
            len(assertions), len({item["name"] for item in assertions})
        )
        names = {item["name"] for item in assertions}
        self.assertIn(
            "chat-contacts:sim-ios:production-authentication-observed",
            names,
        )
        self.assertIn(
            "chat-contacts:sim-ios-peer:"
            "dom-and-screenshot-captured-without-error-boundary",
            names,
        )

    def test_social_convergence_emits_local_direct_scope_assertion(self) -> None:
        gate = SimulatorSocialGate("social-convergence")

        local = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"),
            **self._social_evidence(
                journey_result={"directScope": "local"},
            ),
        )
        scope_assertion = next(
            item
            for item in local
            if item["name"] == "social-convergence:local-direct-scope-proven"
        )
        self.assertTrue(scope_assertion["passed"])
        self.assertTrue(assertions_pass(local))

        federated = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"),
            **self._social_evidence(
                journey_result={"directScope": "federation"},
            ),
        )
        self.assertFalse(assertions_pass(federated))

    def test_moments_requires_native_decoded_and_restored_image(self) -> None:
        gate = SimulatorSocialGate("moments")
        observed = {
            "nativeSelection": {"selectionConfirmed": True},
            "selected": {"width": 64, "height": 64},
            "restored": {"width": 64, "height": 64},
            "removed": True,
        }
        for images, expected in (
            ({}, False),
            ({**observed, "selected": {"width": 0, "height": 64}}, False),
            ({**observed, "restored": {"width": 64, "height": 32}}, False),
            ({**observed, "removed": False}, False),
            (observed, True),
        ):
            with self.subTest(images=images):
                assertions = gate._assertions_from_social_evidence(
                    report_base=gate._result_base("PASS"),
                    **self._social_evidence(journey_result={"nativeComposerImages": images}),
                )
                self.assertEqual(assertions_pass(assertions), expected)

    def test_social_evidence_assertions_fail_closed_on_missing_observation(
        self,
    ) -> None:
        gate = SimulatorSocialGate("chat-contacts")

        unknown_source = self._social_evidence(
            source_identity={"commit": "unknown", "workspaceDigest": "unknown"},
        )
        source_assertions = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"), **unknown_source
        )
        self.assertFalse(assertions_pass(source_assertions))

        missing_auth = self._social_evidence(
            authentication={"sim-ios": {"ptid": "ptid:alice"}},
        )
        auth_assertions = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"), **missing_auth
        )
        failed_auth = next(
            item
            for item in auth_assertions
            if item["name"]
            == "chat-contacts:sim-ios-peer:production-authentication-observed"
        )
        self.assertFalse(failed_auth["passed"])

        broken_capture = self._social_evidence()
        broken_capture["captures"] = {
            "sim-ios": {"clientId": "sim-ios", "screenshot": {"path": "x"}},
            "sim-ios-peer": {
                "clientId": "sim-ios-peer",
                "screenshot": {"path": "x"},
                "dom": {"path": "x"},
            },
        }
        capture_assertions = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"), **broken_capture
        )
        self.assertFalse(assertions_pass(capture_assertions))

    def test_cleanup_failure_does_not_hide_primary_failure(self) -> None:
        artifacts = Artifacts()
        gate = SimulatorSocialGate("social-convergence")

        def record_cleanup_failure(_artifacts: Artifacts) -> None:
            gate.cleanup.append(
                {
                    "clientId": "sim-ios",
                    "resource": "product-harness",
                    "status": "failed",
                    "errorType": "DriverError",
                }
            )

        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "ArtifactSession",
                return_value=artifacts,
            ),
            patch.object(
                gate,
                "_load_social_manifest",
                return_value={"environmentId": ENVIRONMENT_ID},
            ),
            patch.object(
                gate,
                "_run_social_journey",
                side_effect=DriverError("station.add failed"),
            ),
            patch.object(
                gate,
                "_cleanup_sessions",
                side_effect=record_cleanup_failure,
            ),
        ):
            exit_code = gate.execute()

        result = next(
            value
            for path, value, _role in artifacts.writes
            if path.endswith("/result.json")
        )
        self.assertEqual(exit_code, 1)
        self.assertEqual(result["reason"], "station.add failed")
        self.assertEqual(
            result["cleanupReason"],
            "simulator social cleanup was incomplete",
        )

    def test_gate_ids_are_stable_and_scenario_specific(self) -> None:
        self.assertEqual(
            SCENARIO_GATES,
            {
                "ios-social-parity": "mobile-social-ios-native",
                "social-convergence": (
                    "mobile-simulator-social-convergence-e2e"
                ),
                "chat": "mobile-simulator-chat-e2e",
                "chat-contacts": "mobile-simulator-chat-contacts-e2e",
                "recovery": "mobile-simulator-recovery-e2e",
                "recovery-ui": "mobile-simulator-recovery-ui-e2e",
                "moments": "mobile-simulator-moments-e2e",
                "storage-cache-cleanup": "chat-storage-cache-clear-e2e",
                "storage-batch-clear": (
                    "chat-storage-mobile-batch-clear-e2e"
                ),
                "storage-conversation-clear": (
                    "chat-storage-delete-reclaim-e2e"
                ),
                "storage-retention": "chat-storage-retention-e2e",
            },
        )
        self.assertNotEqual(
            SimulatorSocialGate("social-convergence").gate_id,
            SimulatorSocialGate("chat-contacts").gate_id,
        )

    def test_ios_social_parity_declares_one_reusable_runtime(self) -> None:
        self.assertEqual(
            IOS_SOCIAL_RUNTIME_REUSE.scenario_ids,
            IOS_SOCIAL_PARITY_SCENARIOS,
        )
        self.assertEqual(
            IOS_SOCIAL_RUNTIME_REUSE.max_provisioning_runs,
            1,
        )
        self.assertEqual(
            IOS_SOCIAL_RUNTIME_REUSE.max_client_launches,
            2,
        )
        self.assertGreaterEqual(
            IOS_SOCIAL_RUNTIME_REUSE.min_warm_reuse_rate,
            0.8,
        )
        self.assertEqual(
            MobileSocialIOSSimulatorProvisioner
            .additional_fixture_roles_by_gate["mobile-social-ios-native"],
            ("eve",),
        )
        self.assertTrue(MobileSocialIOSSimulatorProvisioner.requires_fixture_mutation)
        self.assertFalse(MobileSocialIOSSimulatorProvisioner.resets_actor_continuity)
        self.assertEqual(
            SimulatorSocialGate("ios-social-parity").environment_id,
            IOS_SOCIAL_ENVIRONMENT_ID,
        )

    def test_active_scenario_cleanup_preserves_failed_suite_report(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        ledger = SuiteRuntimeLedger(
            IOS_SOCIAL_RUNTIME_REUSE,
            suite_runtime_id="mps-09-test",
            source_digest="a" * 40,
            fixture_epoch="fixture-test",
        )
        ledger.record(
            SuiteRuntimeAction.PROVISION,
            resource_id="mobile-social-ios-simulator:test",
        )
        ledger.record(
            SuiteRuntimeAction.SCENARIO_START,
            scenario_id=IOS_SOCIAL_PARITY_SCENARIOS[0],
        )
        gate.suite_runtime_ledger = ledger

        report, cleanup_error = gate._finalize_suite_runtime(
            cleanup_failed=False,
        )

        self.assertIsNotNone(report)
        assert report is not None
        self.assertEqual(report["result"], "FAIL")
        self.assertEqual(
            report["events"][-1]["action"],
            SuiteRuntimeAction.SCENARIO_START.value,
        )
        self.assertIn("SUITE_RUNTIME_CLEANUP_INVALID", cleanup_error)
        self.assertEqual(
            report["findings"][-1]["code"],
            "SUITE_CLEANUP_INCOMPLETE",
        )

    def test_ios_social_parity_records_each_scenario_once(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        result = {
            "uiAction": "ui",
            "receiverAssertion": "receiver",
            "supportingObservation": "supporting",
        }
        with (
            patch.object(
                gate,
                "_run_ios_home_explore",
                return_value=result,
            ),
            patch.object(
                gate,
                "_run_ios_search_profile",
                return_value=result,
            ),
            patch.object(
                gate,
                "_run_ios_circles_publish",
                return_value=result,
            ),
            patch.object(
                gate,
                "_run_ios_thread_reaction",
                return_value=result,
            ),
            patch.object(
                gate,
                "_run_ios_recovery_lifecycle",
                return_value=result,
            ),
            patch.object(
                gate,
                "_run_ios_native_quality",
                return_value=result,
            ),
            patch.object(
                gate,
                "_prepare_private_keys",
                return_value={
                    "endpointPrekeysAvailable": 100,
                    "recoveryPrekeysAvailable": 16,
                },
            ),
        ):
            suite = gate._run_ios_social_parity_suite(
                artifacts=Mock(),
                manifest={"runId": "fixture-epoch"},
                source_identity={"commit": "a" * 40},
                sessions={
                    "sim-ios": object(),
                    "sim-ios-peer": object(),
                },
                actors={
                    "sim-ios": self._actor("sim-ios", "alice"),
                    "sim-ios-peer": self._actor(
                        "sim-ios-peer",
                        "bob",
                    ),
                    "fixture-eve": self._actor("sim-ios", "eve"),
                },
                journey=object(),  # type: ignore[arg-type]
                journey_id="journey",
                capture_public_receiver=Mock(),
            )

        self.assertEqual(
            [entry["scenarioId"] for entry in suite["scenarios"]],
            list(IOS_SOCIAL_PARITY_SCENARIOS),
        )
        self.assertIsNotNone(gate.suite_runtime_ledger)
        gate.suite_runtime_ledger.record(
            SuiteRuntimeAction.CLEANUP_COMPLETE,
        )
        report = gate.suite_runtime_ledger.require_valid()
        self.assertEqual(report["metrics"]["provisioningRuns"], 1)
        self.assertEqual(report["metrics"]["clientLaunches"], 2)
        self.assertEqual(report["metrics"]["completedScenarios"], 6)

    def test_explore_sort_requires_the_visible_sheet_before_selection(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        sender = Mock()
        sender.call_action.return_value = {"postId": "private-post"}
        receiver = Mock()
        sort_sheet_open = False
        hot_selected = False

        def click_visible(script: str, selector: str) -> object:
            nonlocal sort_sheet_open, hot_selected
            if selector.endswith('moments.feed.sort"]'):
                sort_sheet_open = True
            elif selector.endswith('social-explore-sort-hot"]'):
                if not sort_sheet_open:
                    raise GateError("sort option is not on the visible surface")
                hot_selected = True
                sort_sheet_open = False
            return True

        receiver.execute_script.side_effect = click_visible
        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.assert_public_composer_signed",
                return_value={"publicPostId": "42", "publicReceiverReadback": {"postId": "42"}},
            ),
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_wait_ui_attribute"),
            patch.object(gate, "_wait_ui_attribute_value", return_value="explore"),
            patch.object(gate, "_wait_for_moment", return_value={"found": True}),
            patch.object(gate, "_wait_post_visible"),
            patch.object(gate, "_run_ios_public_moment_delete") as delete_moment,
        ):
            result = gate._run_ios_home_explore(
                sender,
                receiver,
                self._actor("sim-ios", "alice"),
                self._actor("sim-ios-peer", "bob"),
                "journey",
                {},
                capture_public_receiver=Mock(),
            )

        self.assertTrue(hot_selected)
        self.assertFalse(sort_sheet_open)
        delete_moment.assert_called_once_with(sender, "42", "public-journey")
        self.assertEqual(
            result["receiverAssertion"],
            "receiver-post:private-post",
        )

    def test_public_moment_delete_requires_unobscured_confirmation_and_cancel_readback(self) -> None:
        gate = SimulatorSocialGate("ios-social-parity")
        session = object()
        controls = Mock()
        card = '[data-acceptance-id="social-moment-card"][data-post-id="42"]'
        trigger = f'{card} [data-acceptance-id="social-moment-actions"]'
        delete = '[data-acceptance-id="social-moment-delete"]'
        confirm = '[role="dialog"] [data-action-id="moment.delete-ok"]'
        cancel = '[role="dialog"] [data-action-id="moment.delete-cancel"]'
        controls.visible.return_value = {"postId": "42", "textVisible": True}

        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.open_mobile_moments_scope") as open_scope,
            patch.object(gate, "_click_ui", controls.click),
            patch.object(gate, "_wait_ui", controls.unobscured),
            patch.object(gate, "_wait_ui_absent", controls.absent),
            patch.object(gate, "_wait_ui_attribute", controls.attribute),
            patch.object(gate, "_wait_post_visible", controls.visible),
        ):
            result = gate._run_ios_public_moment_delete(session, "42", "public-journey")
            open_scope.assert_called_once_with(gate, session, "home")
            self.assertEqual(result["removedPostId"], "42")
            self.assertEqual(result["cancelReadback"], {"postId": "42", "textVisible": True})
            self.assertEqual(controls.mock_calls, [
                call.visible(session, "42", "public-journey"),
                call.click(session, trigger, "Open authored Moment actions"),
                call.click(session, delete, "Open authored Moment delete confirmation"),
                call.unobscured(session, confirm, "Unobscured Moment delete confirmation"),
                call.click(session, cancel, "Cancel authored Moment deletion"),
                call.absent(session, confirm, "Cancelled Moment delete dialog is closed"),
                call.visible(session, "42", "public-journey"),
                call.click(session, trigger, "Open authored Moment actions"),
                call.click(session, delete, "Open authored Moment delete confirmation"),
                call.click(session, confirm, "Confirm authored Moment deletion"),
                call.absent(session, confirm, "Committed Moment delete dialog is closed"),
                call.attribute(session, '[data-acceptance-id="social-moments-page"]',
                               "data-feed-scope", "home", "Author feed remains visible"),
                call.absent(session, card, "Exact authored Moment no longer rendered"),
            ])

            controls.reset_mock()
            controls.unobscured.side_effect = GateError("Confirmation occluded")
            with self.assertRaisesRegex(GateError, "Confirmation occluded"):
                gate._run_ios_public_moment_delete(session, "42", "public-journey")
            self.assertEqual([entry.args[1] for entry in controls.click.call_args_list], [trigger, delete])

    def test_missing_runtime_manifest_blocks_before_journey(self) -> None:
        artifacts = Artifacts()
        gate = SimulatorSocialGate("social-convergence")

        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "ArtifactSession",
                return_value=artifacts,
            ),
            patch.object(
                gate,
                "_load_social_manifest",
                side_effect=SimulatorGateBlocked(
                    "runtime manifest missing",
                    f"{ENVIRONMENT_ID}:manifest",
                ),
            ) as load_manifest,
            patch.object(gate, "_run_social_journey") as run_journey,
            patch.object(gate, "_cleanup_sessions"),
        ):
            exit_code = gate.execute()

        self.assertEqual(exit_code, 2)
        load_manifest.assert_called_once()
        run_journey.assert_not_called()
        result = next(
            value
            for path, value, _role in artifacts.writes
            if path.endswith("/result.json")
        )
        self.assertEqual(result["status"], "BLOCKED")
        self.assertEqual(
            result["blockedResource"],
            f"{ENVIRONMENT_ID}:manifest",
        )

    def test_runtime_manifest_requires_only_same_station_service(self) -> None:
        gate = SimulatorSocialGate("recovery")

        with (
            patch.dict(
                "os.environ",
                {"PT_ACCEPTANCE_RUNTIME_MANIFEST": "/tmp/direct.json"},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "load_runtime_manifest",
                return_value={"environmentId": ENVIRONMENT_ID},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "require_runtime_service",
            ) as require_service,
        ):
            manifest = gate._load_social_manifest()

        self.assertEqual(manifest["environmentId"], ENVIRONMENT_ID)
        require_service.assert_called_once_with(
            manifest,
            "station",
            "station",
        )

    def test_cross_station_manifest_cannot_satisfy_direct_gate(self) -> None:
        gate = SimulatorSocialGate("recovery")

        with (
            patch.dict(
                "os.environ",
                {"PT_ACCEPTANCE_RUNTIME_MANIFEST": "/tmp/social.json"},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "load_runtime_manifest",
                return_value={"environmentId": "mobile-social-simulator"},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "require_runtime_service",
            ),
        ):
            with self.assertRaisesRegex(
                SimulatorGateBlocked,
                ENVIRONMENT_ID,
            ):
                gate._load_social_manifest()

    def test_ios_social_parity_requires_non_destructive_environment(
        self,
    ) -> None:
        gate = SimulatorSocialGate("ios-social-parity")

        with (
            patch.dict(
                "os.environ",
                {"PT_ACCEPTANCE_RUNTIME_MANIFEST": "/tmp/ios-social.json"},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "load_runtime_manifest",
                return_value={"environmentId": IOS_SOCIAL_ENVIRONMENT_ID},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "require_runtime_service",
            ) as require_service,
        ):
            manifest = gate._load_social_manifest()

        self.assertEqual(
            manifest["environmentId"],
            IOS_SOCIAL_ENVIRONMENT_ID,
        )
        require_service.assert_called_once_with(
            manifest,
            "station",
            "station",
        )

    def test_unknown_scenario_fails_before_runtime_allocation(self) -> None:
        with self.assertRaisesRegex(ValueError, "unsupported"):
            SimulatorSocialGate("unknown")

    def test_request_preflight_uses_selected_scenario_before_initialization(self) -> None:
        with patch("tooling.acceptance.core.gate.preflight_gate_entry") as preflight:
            for scenario, gate_id in SCENARIO_GATES.items():
                with self.subTest(scenario=scenario):
                    preflight.reset_mock()
                    gate = SimulatorSocialGate(scenario)
                    preflight.assert_called_once_with(gate_id)
                    self.assertEqual(gate.gate_id, gate_id)

    def test_profile_picker_cancel_excludes_the_webview_recovery_button(self) -> None:
        gate = SimulatorSocialGate("chat-contacts")
        original = {"avatar": "original-avatar", "header": "original-header"}
        journey = Mock()

        def find(using, selector):
            if using == "xpath":
                self.assertIn("not(ancestor::XCUIElementTypeWebView)", selector)
                return "native-photo-cancel"
            return "webview-recovery-cancel"

        def cancel(element):
            self.assertEqual(element, "native-photo-cancel", "Clicked the App recovery Cancel")
            raise RuntimeError("native photo cancellation reached")

        session = SimpleNamespace(
            platform="ios",
            device=SimpleNamespace(identifier="retained-ios"),
            call_action=Mock(side_effect=lambda name, *_: (
                {"profile": original} if name == "settings.profile.update" else original
            )),
            switch_to_native=Mock(),
            switch_to_app_webview=Mock(),
            get_page_source=Mock(return_value="<AppiumAUT/>"),
            screenshot_bytes=Mock(return_value=b"native-png"),
            click_element=Mock(side_effect=cancel),
            find_element=Mock(side_effect=find),
            execute_script=Mock(return_value={"visible": False}),
        )
        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.subprocess.run",
                return_value=SimpleNamespace(returncode=0),
            ),
            patch.object(gate, "_open_native_profile_picker"),
            patch.object(gate, "_wait_for_value", side_effect=lambda read, _: read()),
            self.assertRaisesRegex(RuntimeError, "native photo cancellation reached"),
        ):
            gate._run_native_profile_images(
                artifacts=Mock(), session=session, actor=self._actor("sim-ios", "alice"),
                journey=journey, expected_build_identity={},
            )
        journey._wait_for_mobile_write_admission.assert_called_once_with(
            session, "Native profile avatar picker", force_reconcile=True,
        )

    def test_native_profile_capture_preserves_failure_and_restores_in_webview(self) -> None:
        for restore_fails in (False, True):
            with self.subTest(restore_fails=restore_fails):
                gate = SimulatorSocialGate("chat-contacts")
                original = {"avatar": "original-avatar", "header": "original-header"}
                events = []
                context = {"name": "webview"}
                primary_error = GateError("native picker close failed")

                def switch(name):
                    context["name"] = name
                    events.append(name)

                def action(name, input=None):
                    self.assertEqual(context["name"], "webview")
                    if name == "settings.profile.read":
                        return original
                    if name == "settings.profile.update":
                        self.assertEqual(input, original)
                        events.append("restore")
                        if restore_fails:
                            raise DriverError("original image restore denied")
                        return {"profile": original}
                    return {}

                session = SimpleNamespace(
                    platform="ios",
                    device=SimpleNamespace(identifier="retained-ios"),
                    call_action=Mock(side_effect=action),
                    switch_to_native=lambda: switch("native"),
                    switch_to_app_webview=lambda: switch("webview"),
                    get_page_source=Mock(return_value="<AppiumAUT/>"),
                    screenshot_bytes=Mock(return_value=b"native-png"),
                    click_element=Mock(side_effect=primary_error),
                    execute_script=Mock(return_value={"visible": False}),
                )
                artifacts = Mock()
                artifacts.write_bytes.return_value.to_dict.return_value = {"path": "native"}
                with (
                    patch(
                        "tooling.acceptance.gates.mobile.simulator_social_e2e.subprocess.run",
                        return_value=SimpleNamespace(returncode=0),
                    ),
                    patch.object(gate, "_open_native_profile_picker"),
                    patch.object(gate, "_wait_for_value", side_effect=lambda read, _: read()),
                    patch.object(gate, "_find_native_photo_cancel", return_value="cancel"),
                    self.assertRaises(GateError) as caught,
                ):
                    gate._run_native_profile_images(
                        artifacts=artifacts,
                        session=session,
                        actor=self._actor("sim-ios", "alice"),
                        journey=Mock(),
                        expected_build_identity={},
                    )
                session.screenshot_bytes.assert_called_once_with()
                self.assertEqual(events[-2:], ["webview", "restore"])
                image = artifacts.write_bytes.call_args_list[1]
                self.assertEqual(image.args[1], b"native-png")
                self.assertEqual(image.kwargs["role"], "mobile-profile-image-picker-screenshot/avatar")
                if restore_fails:
                    self.assertIn(str(primary_error), str(caught.exception))
                    self.assertIn("original image restore denied", str(caught.exception))
                    self.assertIs(caught.exception.__cause__, primary_error)
                else:
                    self.assertIs(caught.exception, primary_error)

    def test_cancelled_native_profile_picker_returns_to_hidden_edit_controls(self) -> None:
        gate = SimulatorSocialGate("chat-contacts")
        original = {"avatar": "original-avatar", "header": "original-header"}
        session = SimpleNamespace(
            platform="ios",
            device=SimpleNamespace(identifier="retained-ios"),
            call_action=Mock(side_effect=[original, {}, original, {"profile": original}]),
            switch_to_native=Mock(),
            switch_to_app_webview=Mock(),
            get_page_source=Mock(return_value="<AppiumAUT/>"),
            screenshot_bytes=Mock(return_value=b"native-png"),
            click_element=Mock(),
            execute_script=Mock(return_value={"visible": False}),
        )
        artifacts = Mock()

        def absent(_, selector, label):
            self.assertEqual(label, "Cancelled image edit returns idle")
            self.assertEqual(selector, '[data-action-id="settings.profile.change-avatar"]')
            raise GateError("cancelled edit controls are hidden")

        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.subprocess.run",
                return_value=SimpleNamespace(returncode=0),
            ),
            patch.object(gate, "_open_native_profile_picker"),
            patch.object(gate, "_wait_for_value", side_effect=lambda read, _: read()),
            patch.object(gate, "_find_native_photo_cancel", side_effect=lambda _: (
                None if session.click_element.call_count else "cancel"
            )),
            patch.object(gate, "_wait_ui_absent", side_effect=absent),
            self.assertRaisesRegex(GateError, "cancelled edit controls are hidden"),
        ):
            gate._run_native_profile_images(
                artifacts=artifacts,
                session=session,
                actor=self._actor("sim-ios", "alice"),
                journey=Mock(),
                expected_build_identity={},
            )

    def test_cover_picker_reveals_edit_control_with_native_hold(self) -> None:
        gate = SimulatorSocialGate("chat-contacts")
        session = Mock()
        session.execute_script.side_effect = [{"x": 180, "y": 120}, None]

        with (
            patch.object(gate, "_wait_for_value", side_effect=lambda read, _: read()),
            patch.object(gate, "_click_ui") as click,
        ):
            gate._open_native_profile_picker(session, "header")

        script, selector = session.execute_script.call_args_list[0].args
        self.assertIn("uniqueDOMTarget", script)
        self.assertEqual(selector, '[data-product-surface="settings.summary"] [data-hero-cover]')
        self.assertEqual([entry[0] for entry in session.mock_calls], [
            "execute_script", "switch_to_native", "execute_script", "switch_to_app_webview",
        ])
        self.assertEqual(session.execute_script.call_args.args,
            ("mobile: touchAndHold", {"x": 180, "y": 120, "duration": 0.75}))
        click.assert_called_once_with(session, '[data-action-id="settings.profile.change-header"]',
            "Open the revealed native header photo picker")

    def test_profile_picker_does_not_dispatch_without_a_hittable_target(self) -> None:
        gate = SimulatorSocialGate("chat-contacts")
        session = Mock()
        session.execute_script.return_value = None

        def wait(read, label):
            self.assertIsNone(read())
            raise GateError(label)

        with (
            patch.object(gate, "_wait_for_value", side_effect=wait),
            patch.object(gate, "_click_ui") as click,
            self.assertRaisesRegex(GateError, "Visible avatar edit gesture target"),
        ):
            gate._open_native_profile_picker(session, "avatar")

        session.switch_to_native.assert_not_called()
        click.assert_not_called()

    def test_profile_photo_selection_taps_virtual_item_before_owner_commit(self) -> None:
        gate = SimulatorSocialGate("chat-contacts")
        original = {"avatar": "original-avatar", "header": "original-header", "profileRevision": "0"}
        profile = dict(original)
        selected = []
        readbacks = []
        gestures = []

        def action(name, input=None):
            if name == "settings.profile.read":
                readbacks.append(dict(profile))
                return dict(profile)
            if name == "settings.profile.update":
                return {"profile": original}
            return {}

        def native_script(script, input=None, *_arguments):
            if "const hit = domTarget(target" in script:
                self.assertEqual(input, '[data-product-surface="settings.summary"] [data-hero-avatar]')
                return {"x": 54, "y": 258}
            if script == "mobile: touchAndHold":
                gestures.append(input)
            if script == "mobile: tap":
                self.assertEqual(input, {"elementId": "photo", "x": 66.5, "y": 66.5})
                selected.append(input)
                profile.update(avatar="selected-avatar", profileRevision="1")
            return {"visible": False}

        session = SimpleNamespace(
            platform="ios",
            device=SimpleNamespace(identifier="retained-ios"),
            call_action=Mock(side_effect=action),
            switch_to_native=Mock(),
            switch_to_app_webview=Mock(),
            get_page_source=Mock(return_value=(
                '<App><XCUIElementTypeImage type="XCUIElementTypeImage" name="PXGGridLayout-Info" '
                'label="Photo, seeded" visible="false" x="0" y="312" width="133" height="133"/></App>'
            )),
            screenshot_bytes=Mock(return_value=b"native-png"),
            click_element=Mock(),
            execute_script=Mock(side_effect=native_script),
        )

        def find(_, predicate):
            if "XCUIElementTypeImage" in predicate:
                return "photo"
            if "Add" in predicate or "Done" in predicate:
                return None
            return None if selected else "cancel"

        def wait(read, label):
            if label == "Committed avatar decodes in Me":
                raise GateError("profile commit reached")
            for _ in range(3):
                value = read()
                if value is not None:
                    return value
            raise GateError(f"{label} did not converge")

        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.subprocess.run",
                return_value=SimpleNamespace(returncode=0),
            ),
            patch.object(gate, "_click_ui") as click,
            patch.object(gate, "_wait_ui_absent"),
            patch.object(gate, "_wait_for_value", side_effect=wait),
            patch.object(gate, "_find_native_photo_cancel", side_effect=lambda _: (
                None if session.click_element.call_count else "cancel"
            )),
            patch.object(gate, "_find_native_element_or_none", side_effect=find),
            self.assertRaisesRegex(GateError, "profile commit reached"),
        ):
            gate._run_native_profile_images(
                artifacts=Mock(),
                session=session,
                actor=self._actor("sim-ios", "alice"),
                journey=Mock(),
                expected_build_identity={},
            )
        self.assertEqual(len(selected), 1)
        self.assertEqual(gestures, [{"x": 54, "y": 258, "duration": 0.75}] * 2)
        self.assertEqual(click.call_count, 2)
        self.assertEqual(click.call_args.args[1], '[data-action-id="settings.profile.change-avatar"]')
        session.click_element.assert_called_once_with("cancel")
        self.assertTrue(any(value["profileRevision"] == "1" for value in readbacks))

    def test_visible_profile_recovery_uses_original_restore_and_preserves_all_drafts(self) -> None:
        gate = SimulatorSocialGate("chat-contacts")
        drafts = [
            {"kind": "chat", "targetId": "direct", "payloadSha256": "a" * 64},
            {"kind": "chat", "targetId": "group", "payloadSha256": "b" * 64},
        ]
        for exclusion in (None, "hidden", "inert", "noRects", "invisible"):
            with self.subTest(exclusion=exclusion):
                session = self._visible_dom_session(
                    [{}] if exclusion is None else [{exclusion: True}],
                )
                with (
                    patch.object(DraftRestoration, "_snapshot",
                        return_value={"drafts": drafts}) as snapshot,
                    patch.object(DraftRestoration, "restore",
                        return_value={"durableDraftsPreserved": True}) as restore,
                ):
                    result = gate._draft_restoration(session).restore_visible()
                if exclusion is None:
                    snapshot.assert_called_once()
                    restore.assert_called_once_with(tuple(drafts))
                    self.assertEqual(result, {"durableDraftsPreserved": True})
                else:
                    snapshot.assert_not_called()
                    restore.assert_not_called()
                    self.assertIsNone(result)

    def test_chat_scope_reuses_full_messaging_and_preserves_contact_extensions(
        self,
    ) -> None:
        for scenario in ("chat", "chat-contacts"):
            with self.subTest(scenario=scenario):
                gate = SimulatorSocialGate(scenario)
                artifacts = Artifacts()
                sessions = [Mock(), Mock()]
                actors = {
                    "sim-ios": self._actor("sim-ios", "alice"),
                    "sim-ios-peer": self._actor("sim-ios-peer", "bob"),
                }
                journey = Mock()
                journey.authenticate.return_value = {"authenticated": True}
                journey.run_chat_contacts.return_value = {
                    "scenario": "chat-contacts",
                    "direct": {"messageId": "direct-message"},
                    "group": {"messageId": "group-message"},
                }
                manifest = {
                    "mobileSimulator": {
                        "applications": {"ios": {"buildIdentity": {}}},
                        "appium": {"serverUrl": "http://127.0.0.1:4723"},
                    },
                }
                module = "tooling.acceptance.gates.mobile.simulator_social_e2e."
                with (
                    patch(module + "_validate_source_identity", return_value={
                        "commit": "a" * 40, "workspaceDigest": "clean",
                    }),
                    patch(module + "_validate_runtime_identity", return_value={
                        "appium": "verified",
                    }),
                    patch(module + "MobileMessagingJourney", return_value=journey),
                    patch.object(gate, "_reject_credentials"),
                    patch.object(gate, "_client_specs", return_value=(
                        SimpleNamespace(client_id="sim-ios"),
                        SimpleNamespace(client_id="sim-ios-peer"),
                    )),
                    patch.object(gate, "_start_social_session", side_effect=sessions),
                    patch.object(gate, "_load_actors", return_value=actors),
                    patch.object(gate, "_prepare_actor_identity", return_value={
                        "prepared": True,
                    }),
                    patch.object(gate, "_capture_client", return_value={
                        "screenshot": {"path": "screenshot.png"},
                        "dom": {"path": "dom.html"},
                    }),
                    patch.object(gate, "_run_contact_preferences_and_clipboard") as contacts,
                    patch.object(gate, "_run_native_profile_images") as profile,
                    patch.object(gate, "run_chat_native_media", return_value=self._native_chat_media()) as media,
                    patch.object(gate, "run_chat_native_text", return_value=self._native_chat_text()) as text,
                    patch.object(gate, "run_chat_composer_ux", return_value=self._native_chat_ux()) as ux,
                ):
                    result = gate._run_social_journey(artifacts, manifest)

                journey.run_chat_contacts.assert_called_once_with(
                    sender_session=sessions[0],
                    receiver_session=sessions[1],
                    sender=actors["sim-ios"],
                    receiver=actors["sim-ios-peer"],
                    journey_id=artifacts.run_id[-12:],
                )
                self.assertEqual(result["scenario"], scenario)
                self.assertEqual(result["journey"]["scenario"], scenario)
                self.assertIn("direct", result["journey"])
                self.assertIn("group", result["journey"])
                self.assertEqual(contacts.call_count, int(scenario == "chat-contacts"))
                self.assertEqual(profile.call_count, int(scenario == "chat-contacts"))
                self.assertEqual(media.call_count, int(scenario == "chat"))
                self.assertEqual(ux.call_count, int(scenario == "chat"))
                text.assert_called_once()

    @staticmethod
    def _native_chat_ux() -> dict[str, object]:
        return {
            f"{kind}:{client_id}": {
                state: {
                    "screenshot": {"path": f"{kind}-{client_id}-{state}.png"},
                    **({"keyboardAudit": {"keyboardTop": 600, "textFieldBottom": 500}}
                       if state == "keyboard" else {}),
                    **({"keyboardDismissal": {
                        "visibleKeyboardCount": 0,
                        "accessibility": {"path": f"{kind}-{client_id}-emoji.xml"},
                    }} if state == "emoji" else {}),
                }
                for state in ("default", "keyboard", "emoji", "tools", "sheet")
            }
            for kind in ("direct", "group")
            for client_id in ("sim-ios", "sim-ios-peer")
        }

    @staticmethod
    def _native_chat_text() -> dict[str, object]:
        return {
            kind: {
                direction: {
                    "messageId": f"{kind}-{direction}",
                    "harnessSendUsed": False,
                    "typingCleared": True,
                    "typingObservation": {
                        "state": "cleared", "matchedAtMs": 1, "clearedAtMs": 2,
                        "visible": False, "samples": 3,
                    },
                    "senderUi": {"messageVisible": True, "draftVisible": True},
                    "receiverUi": {"messageVisible": True, "draftVisible": True},
                    "senderReceipt": "read",
                    "receiverCapture": {
                        "dom": {"path": f"{kind}-{direction}.html"},
                        "screenshot": {"path": f"{kind}-{direction}.png"},
                    },
                }
                for direction in ("forward", "reverse")
            }
            for kind in ("direct", "group")
        }

    def test_native_text_uses_four_ui_sends_with_same_id_receiver_and_draft(self) -> None:
        gate = SimulatorSocialGate("chat")
        sender, receiver = Mock(platform="ios"), Mock(platform="ios")
        journey = Mock(spec=MobileMessagingJourney)
        actions = Mock()
        actions.attach_mock(journey._wait_for_mobile_write_admission, "admission")
        sender.execute_script.side_effect = ["read", "delivered"]
        receiver.execute_script.side_effect = ["delivered", "read"]
        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.observe_native_typing",
                  side_effect=lambda **kwargs: kwargs["exercise"]()),
            patch.object(gate, "_open_chat_conversation") as navigate,
            patch.object(gate, "_write_chat_composer_draft"),
            patch.object(gate, "_exercise_chat_native_typing", return_value={
                "matchedAtMs": 1, "clearedAtMs": 2, "visible": False,
            }) as typing,
            patch.object(gate, "_click_ui") as click,
            patch.object(gate, "_reveal_chat_message", side_effect=lambda session, conversation_id, **selector: {
                "messageId": selector.get("message_id") or selector["text"].removeprefix("native-text-text-run-"),
            }) as reveal,
            patch.object(gate, "_wait_for_chat_ui_state", return_value={
                "messageVisible": True, "draftVisible": True,
            }) as visible,
            patch.object(gate, "_capture_client", return_value={
                "dom": {"path": "text.html"}, "screenshot": {"path": "text.png"},
            }),
        ):
            actions.attach_mock(click, "send")
            result = gate.run_chat_native_text(
                artifacts=Artifacts(), sender_session=sender, receiver_session=receiver,
                conversations={
                    "direct": {"conversationId": "direct-id"},
                    "group": {"conversationId": "group-id"},
                },
                journey=journey,
                journey_id="text-run",
            )
        self.assertEqual(navigate.call_count, 4)
        self.assertEqual(click.call_count, 4)
        self.assertEqual(typing.call_count, 4)
        self.assertEqual(journey._wait_for_mobile_write_admission.call_count, 4)
        self.assertEqual(
            [entry[0] for entry in actions.mock_calls],
            ["admission", "send"] * 4,
        )
        self.assertEqual(visible.call_count, 8)
        self.assertEqual(reveal.call_count, 8)
        for index, (kind, direction) in enumerate(
            (kind, direction) for kind in ("direct", "group")
            for direction in ("forward", "reverse")
        ):
            message_id = f"{kind}-{direction}"
            sender_reveal, receiver_reveal = reveal.call_args_list[index * 2:index * 2 + 2]
            expected_sender, expected_receiver = (
                (sender, receiver) if direction == "forward" else (receiver, sender)
            )
            self.assertEqual(sender_reveal.args, (expected_sender, f"{kind}-id"))
            self.assertEqual(sender_reveal.kwargs, {"text": f"native-text-text-run-{kind}-{direction}"})
            self.assertEqual(receiver_reveal.args, (expected_receiver, f"{kind}-id"))
            self.assertEqual(receiver_reveal.kwargs, {"message_id": message_id})
            sender_check, receiver_check = visible.call_args_list[index * 2:index * 2 + 2]
            self.assertEqual(sender_check.kwargs["message_id"], message_id)
            self.assertEqual(receiver_check.kwargs["message_id"], message_id)
            self.assertEqual(sender_check.kwargs["draft_text"], "")
            self.assertEqual(
                receiver_check.kwargs["draft_text"], f"unsent-text-run-{kind}-{direction}",
            )
            self.assertFalse(result[kind][direction]["harnessSendUsed"])
            self.assertTrue(result[kind][direction]["typingCleared"])
            self.assertEqual(result[kind][direction]["typingObservation"]["clearedAtMs"], 2)
        sender.call_action.assert_not_called()
        receiver.call_action.assert_not_called()

    def test_native_text_reveal_does_not_mask_a_visible_send_failure(self) -> None:
        gate = SimulatorSocialGate("chat")
        sender, receiver = Mock(platform="ios"), Mock(platform="ios")
        sender.execute_script.return_value = "write revoked"
        sender.call_action.return_value = {"phase": "PAUSED"}
        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.observe_native_typing",
                  side_effect=lambda **kwargs: kwargs["exercise"]()),
            patch.object(gate, "_open_chat_conversation"),
            patch.object(gate, "_write_chat_composer_draft"),
            patch.object(gate, "_exercise_chat_native_typing"),
            patch.object(gate, "_click_ui"),
            patch.object(gate, "_reveal_chat_message", return_value=None),
            patch.object(gate, "_wait_for_chat_ui_state") as readback,
            self.assertRaisesRegex(GateError, "visible send failed: write revoked"),
        ):
            gate.run_chat_native_text(
                artifacts=Artifacts(), sender_session=sender, receiver_session=receiver,
                conversations={"direct": {"conversationId": "direct-id"}},
                journey=Mock(spec=MobileMessagingJourney), journey_id="failed-send",
            )
        sender.call_action.assert_called_once_with("recovery.snapshot")
        readback.assert_not_called()
        receiver.call_action.assert_not_called()

    def test_native_typing_requires_fresh_start_and_clear_before_returning(self) -> None:
        gate = SimulatorSocialGate("chat")
        sender, receiver = Mock(platform="ios"), Mock(platform="ios")
        receiver.execute_script.side_effect = [False, True]
        observation = Mock()
        observation.read.side_effect = [
            {"matchedAtMs": None},
            {"matchedAtMs": 1},
            {"clearedAtMs": None, "visible": True},
            {"clearedAtMs": 2, "visible": False},
            {"matchedAtMs": 1, "clearedAtMs": 2, "visible": False},
        ]
        observation.__enter__ = Mock(return_value=observation)
        observation.__exit__ = Mock(return_value=False)
        actions = Mock()
        with (
            patch.object(gate, "_write_chat_composer_draft") as write,
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.DOMObservation",
                  return_value=observation) as observe,
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"),
        ):
            actions.attach_mock(write, "write")
            actions.attach_mock(observe, "observe")
            result = gate._exercise_chat_native_typing(
                sender, receiver, text="fresh", label="group reverse",
            )
        self.assertEqual(receiver.execute_script.call_count, 2)
        self.assertEqual(observation.read.call_count, 5)
        self.assertEqual([entry[0] for entry in actions.mock_calls],
                         ["write", "observe", "write", "write"])
        self.assertEqual([entry.args for entry in write.call_args_list],
                         [(sender, ""), (sender, "draft-fresh"), (sender, "")])
        self.assertIs(observe.call_args.args[0], receiver)
        self.assertEqual(result["clearedAtMs"], 2)
        observation.__exit__.assert_called_once()

    def test_native_text_never_sends_after_typing_observation_failure(self) -> None:
        gate = SimulatorSocialGate("chat")
        sender, receiver = Mock(platform="ios"), Mock(platform="ios")
        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.observe_native_typing",
                  side_effect=lambda **kwargs: kwargs["exercise"]()),
            patch.object(gate, "_open_chat_conversation"),
            patch.object(gate, "_write_chat_composer_draft"),
            patch.object(gate, "_exercise_chat_native_typing",
                         side_effect=GateError("visible typing did not converge")),
            patch.object(gate, "_click_ui") as send,
            self.assertRaisesRegex(GateError, "visible typing did not converge"),
        ):
            gate.run_chat_native_text(
                artifacts=Artifacts(), sender_session=sender, receiver_session=receiver,
                conversations={"direct": {"conversationId": "direct-id"}},
                journey=Mock(spec=MobileMessagingJourney), journey_id="failed-typing",
            )
        send.assert_not_called()

    @staticmethod
    def _native_chat_media() -> dict[str, object]:
        return {
            kind: {
                direction: {
                    "image": {
                        "fixturePickerResultInjected": False,
                        "cancelled": {
                            "draftPreserved": True, "attachmentCount": 0, "editableFocus": False,
                        },
                        "receiverDecoded": {"decoded": True},
                        "nativeAccessibility": {"path": f"{kind}/{direction}/picker.xml"},
                        "nativeScreenshot": {"path": f"{kind}/{direction}/picker.png"},
                    },
                    "voice": {
                        "syntheticAudioInjected": False,
                        "receiverBytesOpened": True,
                        "receiverDecoded": {"decoded": True},
                        "receiverPlayback": {"played": True},
                    },
                }
                for direction in ("forward", "reverse")
            }
            for kind in ("direct", "group")
        }

    def test_chat_media_reuses_two_clients_and_swaps_roles_in_direct_and_group(self) -> None:
        gate = SimulatorSocialGate("chat")
        sender = Mock(platform="ios")
        receiver = Mock(platform="ios")
        sender.device.identifier = "owned-sender"
        receiver.device.identifier = "owned-receiver"
        conversations = {
            "direct": {"conversationId": "direct-id"},
            "group": {"conversationId": "group-id"},
        }
        journey = Mock()
        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.subprocess.run",
                  return_value=SimpleNamespace(returncode=0)) as seed,
            patch.object(gate, "_open_chat_conversation") as navigate,
            patch.object(gate, "_run_native_chat_image", return_value={"selected": True}) as image,
            patch.object(gate, "_run_recorded_voice", return_value={"played": True}) as voice,
            patch.object(gate, "_capture_client", return_value={"path": "receiver"}),
        ):
            result = gate.run_chat_native_media(
                artifacts=Artifacts(), sender_session=sender, receiver_session=receiver,
                conversations=conversations, journey=journey, journey_id="media-run",
            )
        self.assertEqual([invocation.args[0][3] for invocation in seed.call_args_list],
                         ["owned-sender", "owned-receiver"])
        self.assertEqual(set(result), {"direct", "group"})
        for index, kind in enumerate(("direct", "group")):
            conversation_id = conversations[kind]["conversationId"]
            self.assertEqual(navigate.call_args_list[index * 2].args, (sender, conversation_id))
            self.assertEqual(navigate.call_args_list[index * 2 + 1].args, (receiver, conversation_id))
            self.assertEqual(navigate.call_args_list[index * 2].kwargs, {"kind": kind})
            self.assertEqual(set(result[kind]), {"forward", "reverse"})
            for direction_index, (direction, author, peer) in enumerate((
                ("forward", sender, receiver), ("reverse", receiver, sender),
            )):
                for action in (image, voice):
                    args = action.call_args_list[index * 2 + direction_index].kwargs
                    self.assertIs(args["sender_session"], author)
                    self.assertIs(args["receiver_session"], peer)
                    self.assertEqual(args["conversation_id"], conversation_id)
                    self.assertEqual(args["journey_id"], f"media-run-{kind}-{direction}")

    def test_recorded_voice_uses_live_permission_prompt_without_simctl_mutation(self) -> None:
        gate = SimulatorSocialGate("chat")
        sender, receiver, journey, artifacts = Mock(), Mock(), Mock(), Mock()
        prepared = {"draft": False, "admission": False}

        def admit(*_args: object, **_kwargs: object) -> None:
            self.assertTrue(prepared["draft"], "admission must settle after draft entry")
            prepared["admission"] = True

        journey._wait_for_mobile_write_admission.side_effect = admit
        sender.click_element.side_effect = lambda _button: self.assertTrue(
            prepared["admission"], "native input cannot precede settled admission",
        )
        sender.get_page_source.return_value = "<App/>"
        sender.screenshot_bytes.return_value = b"png"
        sender.execute_script.side_effect = [
            None,
            None, True,
            DriverError("An attempt was made to operate on a modal dialog when one was not open"),
            False,
            ["Don't Allow", "Allow"], None, True,
            {"events": [{"type": "click", "trusted": True, "reachedVoice": True}]},
            {"filename": "voice.m4a", "durationSeconds": 2.5},
        ]
        receiver.execute_async_script.return_value = {"started": True}
        receiver.execute_script.side_effect = [
            {"played": True, "currentTimeSeconds": 0.2}, None,
        ]
        journey._attachment_available.return_value = True
        message = {
            "messageId": "voice-message",
            "attachments": [{
                "attachmentId": "voice-attachment", "filename": "voice.m4a",
                "mimeType": "audio/mp4", "voiceNote": {"durationMs": 2500},
            }],
        }

        def wait(probe: object, _label: str) -> object:
            for _ in range(3):
                value = probe()
                if value is not None:
                    return value
            raise GateError("recording state did not converge")

        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.subprocess.run",
                  side_effect=AssertionError("Live recorder must not change Simulator permissions")),
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
                  side_effect=[0, 3]),
            patch.object(gate, "_write_chat_composer_draft") as draft,
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_click_ui") as click,
            patch.object(gate, "_find_native_element_or_none", return_value="voice-button"),
            patch.object(gate, "_wait_for_value", side_effect=wait),
            patch.object(gate, "_wait_received_media_message", return_value=message),
            patch.object(gate, "_wait_chat_media", return_value={"decoded": True}),
        ):
            draft.side_effect = lambda *_args: prepared.update(draft=True)
            result = gate._run_recorded_voice(
                artifacts=artifacts,
                sender_session=sender, receiver_session=receiver,
                conversation_id="direct-id", journey_id="live-voice", journey=journey,
            )
        self.assertEqual(sender.switch_to_native.call_count, 3)
        draft.assert_called_once_with(sender, "recorded-voice-live-voice")
        self.assertEqual(journey._wait_for_mobile_write_admission.call_args_list[0].args,
                         (sender, "Native Chat voice sender"))
        self.assertEqual(journey._wait_for_mobile_write_admission.call_args_list[0].kwargs,
                         {"force_reconcile": True})
        sender.click_element.assert_called_once_with("voice-button")
        sender.execute_script.assert_any_call(
            "mobile: alert", {"action": "accept", "buttonLabel": "Allow"},
        )
        self.assertEqual(sender.switch_to_app_webview.call_count, 3)
        self.assertEqual(artifacts.write_bytes.call_count, 2)
        self.assertEqual(artifacts.write_json.call_args.kwargs["role"],
                         "mobile-chat-native-voice-activation/live-voice")
        self.assertEqual([call.args[1] for call in click.call_args_list], [
            '[data-action-id="chat.voice.finish"]',
            '[data-action-id="chat.send-message"]',
        ])
        self.assertEqual(result["receiverPlayback"]["played"], True)
        self.assertFalse(result["syntheticAudioInjected"])

    def test_native_microphone_permission_keeps_absence_and_driver_failures_distinct(self) -> None:
        session = Mock()
        for reason in (
            "no such alert",
            "no alert is present",
            "Appium POST /session/native/execute/sync failed with HTTP 404: "
            "An attempt was made to operate on a modal dialog when one was not open",
        ):
            with self.subTest(reason=reason):
                session.reset_mock()
                session.execute_script.side_effect = DriverError(reason)
                SimulatorSocialGate._accept_native_microphone_permission(session)
                session.execute_script.assert_called_once_with("mobile: alert", {"action": "getButtons"})
        session.reset_mock()
        session.execute_script.side_effect = DriverError("native transport unavailable")
        with self.assertRaisesRegex(DriverError, "native transport unavailable"):
            SimulatorSocialGate._accept_native_microphone_permission(session)
        session.execute_script.assert_called_once()
        session.reset_mock()
        session.execute_script.side_effect = None
        session.execute_script.return_value = ["Cancel", "Delete"]
        with self.assertRaisesRegex(GateError, "Unexpected system alert"):
            SimulatorSocialGate._accept_native_microphone_permission(session)
        session.execute_script.assert_called_once()

    def test_chat_media_proof_rejects_bytes_only_and_injected_capture(self) -> None:
        gate = SimulatorSocialGate("chat")
        for missing in (
            None, "photo", "playback", "microphone", "reverse", "keyboard", "panel",
            "emoji-keyboard", "emoji-keyboard-ax", "visible-emoji-keyboard",
        ):
            with self.subTest(missing=missing):
                media = self._native_chat_media()
                ux = self._native_chat_ux()
                if missing == "photo":
                    media["group"]["reverse"]["image"]["receiverDecoded"] = {}
                elif missing == "playback":
                    media["direct"]["reverse"]["voice"]["receiverPlayback"] = {}
                elif missing == "microphone":
                    media["group"]["forward"]["voice"]["syntheticAudioInjected"] = True
                elif missing == "reverse":
                    del media["direct"]["reverse"]
                elif missing == "keyboard":
                    del ux["direct:sim-ios"]["keyboard"]["keyboardAudit"]
                elif missing == "panel":
                    del ux["group:sim-ios-peer"]["tools"]
                elif missing == "emoji-keyboard":
                    del ux["direct:sim-ios"]["emoji"]["keyboardDismissal"]
                elif missing == "emoji-keyboard-ax":
                    ux["group:sim-ios-peer"]["emoji"]["keyboardDismissal"]["accessibility"] = {}
                elif missing == "visible-emoji-keyboard":
                    ux["direct:sim-ios-peer"]["emoji"]["keyboardDismissal"]["visibleKeyboardCount"] = 1
                evidence = self._social_evidence(journey_result={
                    "nativeMedia": media, "nativeText": self._native_chat_text(),
                    "composerUx": ux,
                })
                assertions = gate._assertions_from_social_evidence(
                    report_base=gate._result_base("PASS"), **evidence,
                )
                self.assertEqual(assertions_pass(assertions), missing is None)
        assertions = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"), **self._social_evidence(),
        )
        self.assertFalse(assertions_pass(assertions))

    def test_chat_keyboard_dismissal_waits_for_native_visibility(self) -> None:
        session = Mock()
        visible = (
            '<AppiumAUT><XCUIElementTypeApplication>'
            '<XCUIElementTypeKeyboard visible="true"/>'
            '</XCUIElementTypeApplication></AppiumAUT>'
        )
        hidden = visible.replace('visible="true"', 'visible="false"')
        session.get_page_source.side_effect = (visible, hidden)
        with patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            observation = SimulatorSocialGate("chat")._wait_for_chat_keyboard_dismissal(session)
        self.assertEqual(observation["visibleKeyboardCount"], 0)
        self.assertEqual(observation["markup"], hidden)
        session.switch_to_native.assert_called_once()
        self.assertEqual(session.get_page_source.call_count, 2)

    def test_chat_geometry_retains_two_frames_and_captures_callback_failures(self) -> None:
        session = Mock()
        session.execute_script.side_effect = (True, {"state": "done", "value": {}}, True)
        SimulatorSocialGate("chat")._read_chat_composer_geometry(session)
        script, key = session.execute_script.call_args_list[0].args
        for mode in ("ok", "geometry-error", "schedule-error", "cancel"):
            with self.subTest(mode=mode):
                completed = subprocess.run(
                    ["node", "-e", """
const {script,key,mode}=JSON.parse(require('fs').readFileSync(0,'utf8'));
const frames=[];let scheduled=0;
global.window={innerWidth:390,innerHeight:844};
global.requestAnimationFrame=callback=>{
  scheduled++;
  if(mode==='schedule-error'&&scheduled===2)throw Error('second frame failed');
  frames.push(callback);
};
const rect=(top,bottom)=>({left:0,right:390,top,bottom});
const node=(top,bottom)=>({
  closest:()=>null,getClientRects:()=>[{}],getBoundingClientRect:()=>rect(top,bottom),
});
const frame={...node(700,800),querySelectorAll:()=>Array(3).fill(node(700,800))};
const row=node(650,682),bubble=node(650,682),header=node(0,50);
const page={...node(0,844),querySelector:()=>header,querySelectorAll:selector=>{
  if(selector==='[data-appearance="composer"]')return [frame];
  if(selector==='[data-message-ulid]')return [row];
  if(selector.includes('message-bubble-row'))return [bubble];
  return [];
}};
const input={...node(700,800),closest:selector=>{
  if(selector==='.chat-thread-page')return page;
  if(selector==='[data-appearance="composer"]')return frame;
  return null;
}};
global.document={
  activeElement:input,
  querySelectorAll:selector=>selector.includes('textarea')?[input]:[],
  createElement:()=>({getContext:()=>({fillStyle:''})}),
};
global.getComputedStyle=n=>{
  if(mode==='geometry-error')throw Error('layout read failed');
  return {
    backgroundColor:n===input?'rgba(0, 0, 0, 0)':n===bubble?'#111111':'#ffffff',
    color:'#ffffff',borderTopWidth:'0px',
    getPropertyValue:name=>name==='--pt-ownBubble'?'#111111':
      name==='--chat-scroll-bottom-clearance'?'12':'#ffffff',
  };
};
const start=new Function(script)(key),before=JSON.parse(JSON.stringify(window[key]));
if(mode==='cancel')delete window[key];
frames.shift()();
const first=window[key]?JSON.parse(JSON.stringify(window[key])):null;
if(frames.length)frames.shift()();
const second=window[key]?JSON.parse(JSON.stringify(window[key])):null;
delete window[key];
process.stdout.write(JSON.stringify({start,before,first,second,scheduled,clean:!(key in window)}));
"""],
                    input=json.dumps({"script": script, "key": key, "mode": mode}),
                    text=True, capture_output=True, check=True, timeout=10,
                )
                result = json.loads(completed.stdout)
                self.assertTrue(result["start"])
                self.assertEqual(result["before"], {"state": "pending"})
                self.assertEqual(result["scheduled"], 2)
                self.assertTrue(result["clean"])
                if mode == "cancel":
                    self.assertIsNone(result["first"])
                    self.assertIsNone(result["second"])
                elif mode.endswith("error"):
                    self.assertEqual(result["second"]["state"], "error")
                    self.assertIn("failed", result["second"]["error"])
                else:
                    self.assertEqual(result["first"], {"state": "pending"})
                    self.assertEqual(result["second"]["state"], "done")
                    observation = result["second"]["value"]
                    for field in (
                        "sharedFrame", "embeddedInput", "neutralCanvas",
                        "ownBubblesAligned", "controlsContained", "editableFocus",
                    ):
                        self.assertIs(observation[field], True)
                    self.assertEqual(observation["lastMessageClearance"], 18)
                    self.assertEqual(observation["requiredClearance"], 12)
                    self.assertEqual(observation["panelCount"], 0)

    def test_chat_geometry_waits_for_result_and_removes_its_exact_slot(self) -> None:
        session = Mock()
        expected = {"lastMessageClearance": 18}
        session.execute_script.side_effect = (
            True, {"state": "pending"}, {"state": "done", "value": expected}, True,
        )
        with patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            result = SimulatorSocialGate("chat")._read_chat_composer_geometry(session)
        self.assertEqual(result, expected)
        key = session.execute_script.call_args_list[0].args[1]
        self.assertTrue(all(call.args[1] == key for call in session.execute_script.call_args_list))
        self.assertEqual(session.execute_script.call_args.args[0],
                         "delete window[arguments[0]]; return true;")
        session.execute_async_script.assert_not_called()

    def test_chat_draft_writer_preserves_input_and_two_frames_without_async_transport(self) -> None:
        session = Mock()
        session.execute_script.side_effect = (True, {"state": "done", "value": "draft"}, True)
        SimulatorSocialGate("chat")._write_chat_composer_draft(session, "draft")
        script, key, text = session.execute_script.call_args_list[0].args
        session.execute_async_script.assert_not_called()
        for mode in ("ok", "missing", "mismatch", "callback-error", "schedule-error", "cancel", "supersede"):
            with self.subTest(mode=mode):
                completed = subprocess.run(["node", "-e", """
const {script,key,text,mode}=JSON.parse(require('fs').readFileSync(0,'utf8'));
const frames=[],events=[];let scheduled=0,executed=0;
global.window={};
global.requestAnimationFrame=callback=>{
  scheduled++;
  if(mode==='schedule-error'&&scheduled===2)throw Error('second frame failed');
  frames.push(callback);
};
class TextArea {
  constructor(){this.isConnected=true;this.draft='';}
  get tagName(){return 'TEXTAREA';}
  matches(){return false;}
  getBoundingClientRect(){return {left:20,right:100,top:20,bottom:60};}
  get value(){return this.draft;}
  set value(value){this.draft=value;}
  closest(){return null;}
  getClientRects(){return [{}];}
  dispatchEvent(event){events.push({type:event.type,bubbles:event.bubbles,value:this.value});}
}
global.HTMLTextAreaElement=TextArea;
const input=new TextArea();
global.document={visibilityState:'visible',elementFromPoint:()=>input,
  querySelectorAll:selector=>mode==='missing'||selector.includes('aria-modal')?[]:[input]};
global.innerWidth=640;global.innerHeight=480;global.devicePixelRatio=1;
global.getComputedStyle=()=>{
  if(mode==='callback-error'&&executed)throw Error('layout read failed');
  return {visibility:'visible'};
};
const run=new Function(script);
const start=run(key,text),before=JSON.parse(JSON.stringify(window[key]));
if(mode==='cancel')delete window[key];
if(mode==='mismatch')input.value='other';
if(mode==='supersede')run(key,'new draft');
const after=[];
while(frames.length){executed++;frames.shift()();after.push(window[key]?JSON.parse(JSON.stringify(window[key])):null);}
const value=input.value;
delete window[key];
process.stdout.write(JSON.stringify({start,before,after,events,value,scheduled,clean:!(key in window)}));
"""], input=json.dumps({"script": script, "key": key, "text": text, "mode": mode}),
                    text=True, capture_output=True, check=True)
                observed = json.loads(completed.stdout)
                self.assertIs(observed["start"], True)
                self.assertTrue(observed["clean"])
                if mode == "missing":
                    self.assertEqual(observed["before"], {"state": "done", "value": None})
                    self.assertEqual(observed["events"], [])
                    continue
                self.assertEqual(observed["before"], {"state": "pending"})
                self.assertEqual(observed["events"][0], {
                    "type": "input", "bubbles": True, "value": text,
                })
                if mode == "cancel":
                    self.assertEqual(observed["after"], [None, None])
                elif mode.endswith("error"):
                    self.assertEqual(observed["after"][-1]["state"], "error")
                    self.assertIn("failed", observed["after"][-1]["error"])
                elif mode == "supersede":
                    self.assertEqual(observed["after"][:-1], [{"state": "pending"}] * 3)
                    self.assertEqual(observed["after"][-1], {"state": "done", "value": "new draft"})
                    self.assertEqual(observed["value"], "new draft")
                else:
                    self.assertEqual(observed["after"][0], {"state": "pending"})
                    self.assertEqual(observed["after"][-1], {
                        "state": "done", "value": None if mode == "mismatch" else text,
                    })

    def test_chat_draft_writer_retries_only_completed_mismatches_and_cleans_its_slot(self) -> None:
        session = Mock()
        session.execute_script.side_effect = (
            True, {"state": "pending"}, {"state": "done", "value": None},
            True, {"state": "done", "value": ""}, True,
        )
        with patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            SimulatorSocialGate("chat")._write_chat_composer_draft(session, "")
        calls = session.execute_script.call_args_list
        key = calls[0].args[1]
        self.assertEqual(calls[0].args, calls[3].args)
        self.assertTrue(all(call.args[1] == key for call in calls))
        self.assertEqual(calls[-1].args[0], "delete window[arguments[0]]; return true;")
        session.execute_async_script.assert_not_called()

    def test_chat_draft_read_rejects_restoration_after_the_two_frame_callback(self) -> None:
        session = Mock()
        session.execute_script.side_effect = (
            True, {"state": "done", "value": "draft"}, True,
        )
        SimulatorSocialGate("chat")._write_chat_composer_draft(session, "draft")
        start, key, text = session.execute_script.call_args_list[0].args
        read = session.execute_script.call_args_list[1].args[0]
        for mode in ("unchanged", "late-restore", "removed", "hidden", "disconnected"):
            with self.subTest(mode=mode):
                completed = subprocess.run(["node", "-e", """
const {start,read,key,text,mode}=JSON.parse(require('fs').readFileSync(0,'utf8'));
const frames=[],events=[];
global.window={};
global.requestAnimationFrame=callback=>frames.push(callback);
class TextArea {
  constructor(){this.isConnected=true;this.draft='';}
  get tagName(){return 'TEXTAREA';}
  matches(){return false;}
  getBoundingClientRect(){return {left:20,right:100,top:20,bottom:60};}
  get value(){return this.draft;}
  set value(value){this.draft=value;}
  closest(){return null;}
  getClientRects(){return [{}];}
  dispatchEvent(event){events.push({type:event.type,bubbles:event.bubbles,value:this.value});}
}
global.HTMLTextAreaElement=TextArea;
const input=new TextArea();
global.document={visibilityState:'visible',elementFromPoint:()=>input,
  querySelectorAll:selector=>selector.includes('aria-modal')?[]:[input]};
global.innerWidth=640;global.innerHeight=480;global.devicePixelRatio=1;
global.getComputedStyle=()=>({visibility:'visible'});
const write=new Function(start), poll=new Function(read);
write(key,text);
while(frames.length)frames.shift()();
const completedSnapshot=JSON.parse(JSON.stringify(window[key]));
if(mode==='late-restore')input.value='retained unsent text';
if(mode==='removed')document.querySelectorAll=()=>[];
if(mode==='hidden')getComputedStyle=()=>({visibility:'hidden'});
if(mode==='disconnected')input.isConnected=false;
const current=poll(key);
let retried=null;
if(mode==='late-restore'){
  write(key,text);
  while(frames.length)frames.shift()();
  retried=poll(key);
}
delete window[key];
process.stdout.write(JSON.stringify({completedSnapshot,current,retried,events,clean:!(key in window)}));
"""], input=json.dumps({
                    "start": start, "read": read, "key": key, "text": text, "mode": mode,
                }), text=True, capture_output=True, check=True, timeout=10)
                observed = json.loads(completed.stdout)
                self.assertEqual(observed["completedSnapshot"], {"state": "done", "value": text})
                self.assertTrue(observed["clean"])
                if mode == "unchanged":
                    self.assertEqual(observed["current"]["value"], text)
                elif mode == "late-restore":
                    self.assertEqual(observed["current"]["value"], "retained unsent text")
                    self.assertEqual(observed["retried"], {"state": "done", "value": text})
                    self.assertEqual(len(observed["events"]), 2)
                else:
                    self.assertIsNone(observed["current"]["value"])

    def test_chat_draft_writer_fails_closed_on_callback_transport_and_invalid_results(self) -> None:
        gate = SimulatorSocialGate("chat")
        for value in (
            None, {"state": "invalid"}, {"state": "done"}, {"state": "done", "value": False},
            {"state": "error", "error": "input read failed"}, DriverError("transport failed"),
        ):
            with self.subTest(value=value):
                session = Mock()
                session.execute_script.side_effect = (True, value, True)
                with self.assertRaises((GateError, DriverError)):
                    gate._write_chat_composer_draft(session, "draft")
                self.assertEqual(session.execute_script.call_args.args[0],
                                 "delete window[arguments[0]]; return true;")
        for started in (False, DriverError("start transport failed")):
            session = Mock()
            session.execute_script.side_effect = (started, True)
            with self.assertRaises((GateError, DriverError)):
                gate._write_chat_composer_draft(session, "draft")
            self.assertEqual(session.execute_script.call_count, 2)
        session = Mock()
        session.execute_script.side_effect = (True, {"state": "pending"}, True)
        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
                  side_effect=(0, 0, 31)),
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"),
            self.assertRaisesRegex(GateError, "did not converge"),
        ):
            gate._write_chat_composer_draft(session, "draft")
        session.execute_script.side_effect = (True, {"state": "done", "value": "draft"}, False)
        with self.assertRaisesRegex(GateError, "slot cleanup failed"):
            gate._write_chat_composer_draft(session, "draft")

    def test_chat_geometry_fails_closed_and_cleans_up_on_missing_or_failed_reads(self) -> None:
        gate = SimulatorSocialGate("chat")
        for value in (
            None, {"state": "invalid"}, {"state": "done"},
            {"state": "error", "error": "layout read failed"}, DriverError("transport failed"),
        ):
            with self.subTest(value=value):
                session = Mock()
                session.execute_script.side_effect = (True, value, True)
                with self.assertRaises((GateError, DriverError)):
                    gate._read_chat_composer_geometry(session)
                self.assertEqual(session.execute_script.call_args.args[0],
                                 "delete window[arguments[0]]; return true;")
        for started in (False, DriverError("start transport failed")):
            session = Mock()
            session.execute_script.side_effect = (started, True)
            with self.assertRaises((GateError, DriverError)):
                gate._read_chat_composer_geometry(session)
            self.assertEqual(session.execute_script.call_count, 2)
        session = Mock()
        session.execute_script.side_effect = (True, {"state": "pending"}, True)
        with (
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
                  side_effect=(0, 0, 31)),
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"),
            self.assertRaisesRegex(GateError, "did not converge"),
        ):
            gate._read_chat_composer_geometry(session)
        self.assertEqual(session.execute_script.call_count, 3)
        session.execute_script.side_effect = (True, {"state": "done", "value": {}}, False)
        with self.assertRaisesRegex(GateError, "slot cleanup failed"):
            gate._read_chat_composer_geometry(session)

    def test_chat_composer_serializes_real_keyboard_artifact_references(self) -> None:
        gate = SimulatorSocialGate("chat")
        sessions = {client: Mock() for client in ("sim-ios", "sim-ios-peer")}
        observation = {
            **{key: True for key in (
                "sharedFrame", "embeddedInput", "neutralCanvas",
                "ownBubblesAligned", "controlsContained",
            )},
            "frame": {"left": 0, "right": 390, "top": 700, "bottom": 800},
            "viewport": {"width": 390, "height": 844},
            "lastMessageClearance": 18, "requiredClearance": 12,
            "editableFocus": False, "panelCount": 1,
            "sheet": {"left": 0, "right": 390, "top": 400, "bottom": 844},
        }
        for session in sessions.values():
            def execute(script: str, *args: object) -> object:
                if "const result={state:'pending'}" in script or script.startswith("delete window["):
                    return True
                if script == "return window[arguments[0]];":
                    return {"state": "done", "value": dict(observation)}
                return ""

            session.execute_script.side_effect = execute
            session.get_page_source.return_value = "<App/>"
            session.screenshot_bytes.return_value = b"png"
        artifacts = Mock()

        def write_bytes(path: str, _data: bytes, *, media_type: str, role: str) -> ArtifactRef:
            return ArtifactRef.from_dict({
                "artifactKind": "acceptance-artifact-ref",
                "workspaceId": "a" * 16,
                "gateId": gate.gate_id,
                "runId": Artifacts.run_id,
                "path": path, "sha256": "b" * 64, "mediaType": media_type,
            })

        artifacts.write_bytes.side_effect = write_bytes
        with (
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_click_ui"),
            patch.object(gate, "_write_chat_composer_draft"),
            patch.object(gate, "_find_native_element_or_none", return_value="native-control"),
            patch.object(gate, "_wait_for_chat_keyboard_dismissal", return_value={
                "visibleKeyboardCount": 0, "markup": "<App/>",
            }),
            patch("tooling.acceptance.gates.mobile.simulator_social_e2e.audit_keyboard_tree",
                  return_value={"keyboardTop": 600, "textFieldBottom": 500}),
            patch.object(gate, "_wait_for_visible_chat_images", return_value={
                "ready": True, "images": [],
            }),
        ):
            ux = gate.run_chat_composer_ux(
                artifacts=artifacts, sessions=sessions,
                conversations={
                    "direct": {"conversationId": "direct-id"},
                    "group": {"conversationId": "group-id"},
                },
            )
        json.dumps(ux)
        for session in sessions.values():
            session.execute_async_script.assert_not_called()
        self.assertEqual(len(ux), 4)
        self.assertTrue(all(set(states) == {"default", "keyboard", "emoji", "tools", "sheet"}
                            for states in ux.values()))
        for states in ux.values():
            ref = ArtifactRef.from_dict(states["emoji"]["keyboardDismissal"]["accessibility"])
            self.assertTrue(ref.path.endswith("-emoji/accessibility.xml"))
        assertions = gate._assertions_from_social_evidence(
            report_base=gate._result_base("PASS"),
            **self._social_evidence(journey_result={
                "nativeMedia": self._native_chat_media(),
                "nativeText": self._native_chat_text(), "composerUx": ux,
            }),
        )
        self.assertTrue(assertions_pass(assertions))

    def test_chat_image_capture_waits_for_reopened_images_to_decode(self) -> None:
        session = Mock()
        pending = {"ready": False, "images": [{"attachmentId": "image", "naturalWidth": 0}]}
        decoded = {"ready": True, "images": [{"attachmentId": "image", "naturalWidth": 220}]}
        session.execute_script.side_effect = (pending, decoded)
        with patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            result = SimulatorSocialGate("chat")._wait_for_visible_chat_images(session)
        self.assertEqual(result, decoded)
        self.assertEqual(session.execute_script.call_count, 2)

    def test_chat_image_capture_preserves_failed_decode_observation(self) -> None:
        gate = SimulatorSocialGate("chat")
        session = Mock()
        broken = {"ready": False, "images": [{"attachmentId": "image", "naturalWidth": 0}]}
        session.execute_script.return_value = broken

        def exhausted(read, label):
            self.assertIsNone(read())
            raise GateError(f"{label} did not converge")

        with patch.object(gate, "_wait_for_value", side_effect=exhausted):
            with self.assertRaisesRegex(GateError, 'last image observation=.*"naturalWidth": 0'):
                gate._wait_for_visible_chat_images(session)

    def test_chat_keyboard_dismissal_does_not_hide_native_read_failures(self) -> None:
        for markup, reason in (
            ("<AppiumAUT>", "malformed"),
            ("<AppiumAUT/>", "no application"),
        ):
            with self.subTest(markup=markup):
                session = Mock()
                session.get_page_source.return_value = markup
                with self.assertRaisesRegex(GateError, reason):
                    SimulatorSocialGate("chat")._wait_for_chat_keyboard_dismissal(session)
        session = Mock()
        session.get_page_source.side_effect = DriverError("native read failed")
        with self.assertRaisesRegex(DriverError, "native read failed"):
            SimulatorSocialGate("chat")._wait_for_chat_keyboard_dismissal(session)
        session.get_page_source.assert_called_once()

    def test_native_text_proof_rejects_projection_only_missing_reverse_and_draft_loss(self) -> None:
        for scenario in ("chat", "chat-contacts"):
            gate = SimulatorSocialGate(scenario)
            for missing in (
                "receiver-dom", "reverse", "draft", "receipt", "harness-send",
                "typing-start", "typing-clear", "typing-still-visible", "typing-order",
            ):
                with self.subTest(scenario=scenario, missing=missing):
                    text = self._native_chat_text()
                    row = text["group"]["reverse"]
                    if missing == "receiver-dom":
                        row["receiverCapture"] = {}
                    elif missing == "reverse":
                        del text["group"]["reverse"]
                    elif missing == "draft":
                        row["receiverUi"]["draftVisible"] = False
                    elif missing == "receipt":
                        row["senderReceipt"] = "sent"
                    elif missing == "typing-start":
                        row["typingObservation"]["matchedAtMs"] = None
                    elif missing == "typing-clear":
                        row["typingObservation"]["clearedAtMs"] = None
                    elif missing == "typing-still-visible":
                        row["typingObservation"]["visible"] = True
                    elif missing == "typing-order":
                        row["typingObservation"]["clearedAtMs"] = 0
                    else:
                        row["harnessSendUsed"] = True
                    assertions = gate._assertions_from_social_evidence(
                        report_base=gate._result_base("PASS"),
                        **self._social_evidence(journey_result={
                            "nativeMedia": self._native_chat_media(), "nativeText": text,
                        }),
                    )
                    self.assertFalse(assertions_pass(assertions))

    def test_chat_group_route_uses_the_group_conversation_descriptor(self) -> None:
        session = Mock()
        with patch.object(SimulatorSocialGate, "_wait_for_value") as mounted:
            SimulatorSocialGate._open_chat_conversation(session, "group-id", kind="group")
        self.assertEqual(mounted.call_args.args[1], "Exact Chat conversation and composer are mounted")
        self.assertEqual(session.call_action.call_args.args, (
            "navigation.apply",
            {"kind": "detail.push", "route": {
                "routeId": "detail:group-conversation", "groupUlid": "group-id",
            }},
        ))

    def test_chat_navigation_waits_for_the_requested_visible_composer(self) -> None:
        for kind, route in (("direct", "detail:chat-conversation"), ("group", "detail:group-conversation")):
            with self.subTest(kind=kind):
                ready = {"attributes": {"data-navigation-frame": f"{route}:target",
                                        "data-navigation-active": "true"}, "composerReady": True}
                readers = [
                    self._visible_dom_session([{
                        **ready, "attributes": {**ready["attributes"], "data-navigation-frame": f"{route}:old"},
                    }]),
                    self._visible_dom_session([{**ready, "hidden": True}]),
                    self._visible_dom_session([{**ready, "composerReady": False}]),
                    self._visible_dom_session([ready]),
                ]
                session = Mock()
                session.execute_script.side_effect = lambda *args: readers.pop(0).execute_script(*args)
                with patch.object(SimulatorSocialGate, "_wait_for_value", side_effect=self._bounded_media_wait):
                    SimulatorSocialGate._open_chat_conversation(session, "target", kind=kind)
                self.assertEqual(session.execute_script.call_count, 4)
                self.assertEqual(session.execute_script.call_args.args[1], f"{route}:target")

    def test_chat_input_requires_the_controlled_value_after_render(self) -> None:
        gate = object.__new__(SimulatorSocialGate)
        for rollback in (False, True):
            with self.subTest(rollback=rollback):
                state = {"rollback": rollback, "calls": 0, "events": 0}
                session = Mock()

                def execute(script: str, key: str, *arguments: str) -> object:
                    if "return window[arguments[0]] && (result =>" in script:
                        return state["slot"]
                    if script.startswith("delete window["):
                        del state["slot"]
                        return True
                    text = arguments[0]
                    completed = subprocess.run(
                        ["node", "-e", """
const i = JSON.parse(require('fs').readFileSync(0, 'utf8')), s = i.state;
class TextArea {
  get tagName(){return 'TEXTAREA';}
  matches(){return false;}
  getBoundingClientRect(){return {left:20,right:100,top:20,bottom:60};}
  get value() {return this.current ?? 'retained';}
  set value(value) {this.current = value;}
  closest() {return null;}
  getClientRects() {return [{}];}
  dispatchEvent() {s.events++;}
  get isConnected() {return true;}
}
const input = new TextArea();
global.window = {};
global.HTMLTextAreaElement = TextArea;
global.document = {visibilityState:'visible',elementFromPoint:()=>input,
  querySelectorAll:selector=>selector.includes('aria-modal')?[]:[input]};
global.innerWidth=640;global.innerHeight=480;global.devicePixelRatio=1;
global.getComputedStyle = () => ({visibility: 'visible'});
global.Event = class {};
let frames = 0;
global.requestAnimationFrame = callback => {
  if (++frames === 2 && s.rollback && s.calls === 0) input.value = 'retained';
  callback();
};
const result = new Function(i.script)(i.key, i.text);
s.slot = window[i.key];
s.calls++;
process.stdout.write(JSON.stringify({result, state: s}));
"""],
                        input=json.dumps({"script": script, "key": key, "text": text, "state": state}),
                        capture_output=True, text=True, check=True, timeout=10,
                    )
                    output = json.loads(completed.stdout)
                    state.update(output["state"])
                    return output["result"]

                session.execute_script.side_effect = execute
                with patch.object(gate, "_wait_for_value", side_effect=self._bounded_media_wait):
                    gate._write_chat_composer_draft(session, "")
                self.assertEqual(state["calls"], 2 if rollback else 1)
                self.assertEqual(state["events"], state["calls"])
                session.execute_async_script.assert_not_called()
                session.call_action.assert_not_called()

    def test_native_chat_album_action_retains_draft_and_preserves_failed_entry(self) -> None:
        gate = SimulatorSocialGate("chat")
        session = Mock()
        session.get_page_source.return_value = "<App><Button label='Album'/></App>"
        session.screenshot_bytes.return_value = b"png"
        artifacts = Mock()
        predicates: list[str] = []

        def find(_session: object, predicate: str) -> str | None:
            predicates.append(predicate)
            if "label == 'Album'" not in predicate:
                return None
            return (
                "native-album-menu-item"
                if "type == 'XCUIElementTypeButton'" in predicate
                and "type == 'XCUIElementTypeMenuItem'" in predicate
                else "same-label-toolbar-trigger"
            )

        def wait(read: object, label: str) -> object:
            value = read()
            if value is None:
                raise GateError("picker unavailable")
            return value

        with (
            patch.object(gate, "_write_chat_composer_draft") as write,
            patch.object(gate, "_click_ui") as click,
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_find_native_element_or_none", side_effect=find),
            patch.object(gate, "_wait_for_value", side_effect=wait),
        ):
            with self.assertRaisesRegex(GateError, "picker unavailable"):
                gate._run_native_chat_image(
                    artifacts=artifacts, sender_session=session, receiver_session=Mock(),
                    conversation_id="direct", journey_id="media", journey=Mock(),
                )
        session.switch_to_native.assert_called_once()
        self.assertEqual(
            [invocation.args[1] for invocation in write.call_args_list],
            ["", "native-image-media"],
        )
        click.assert_called_once_with(
            session, '[data-action-id="chat.composer.tools"]', "Open Chat composer tools",
        )
        session.click_element.assert_called_once_with("native-album-menu-item")
        session.find_element.assert_not_called()
        self.assertIn("visible == true", predicates[0])
        self.assertEqual(artifacts.write_bytes.call_count, 4)
        self.assertTrue(all("menu-1" in call.args[0] for call in artifacts.write_bytes.call_args_list[:2]))
        self.assertTrue(all("entry-1" in call.args[0] for call in artifacts.write_bytes.call_args_list[2:]))

    def test_native_photo_selection_taps_virtual_item_and_waits_for_enabled_confirm_and_closure(self) -> None:
        gate = SimulatorSocialGate("chat")
        session = Mock()
        session.get_page_source.return_value = (
            '<App><XCUIElementTypeImage type="XCUIElementTypeImage" name="PXGGridLayout-Info" '
            'label="Photo, seeded" visible="false" x="0" y="312" width="133" height="133"/></App>'
        )
        predicates: list[str] = []
        replies = iter(("photo", None, "confirm", "confirm", None))

        def find(_session: object, predicate: str) -> str | None:
            predicates.append(predicate)
            return next(replies)

        def wait(read: object, _label: str) -> object:
            for _ in range(3):
                value = read()
                if value is not None:
                    return value
            raise GateError("native state did not converge")

        with (
            patch.object(gate, "_find_native_element_or_none", side_effect=find),
            patch.object(gate, "_wait_for_value", side_effect=wait),
        ):
            result = gate._select_native_photo(session, confirm_selection=True)
        session.execute_script.assert_called_once_with(
            "mobile: tap", {"elementId": "photo", "x": 66.5, "y": 66.5},
        )
        session.click_element.assert_called_once_with("confirm")
        self.assertTrue(all("enabled == true" in p for p in predicates[1:3]))
        self.assertTrue(all("visible == true" in p for p in predicates[3:]))
        self.assertTrue(result["selectionConfirmed"])
        self.assertTrue(result["pickerClosed"])

    def test_native_photo_evidence_roles_are_unique_across_direct_and_group_and_picker_attempts(self) -> None:
        gate = SimulatorSocialGate("chat")
        sender, receiver, journey, artifacts = Mock(), Mock(), Mock(), Mock()
        sender.get_page_source.return_value = "<App/>"
        sender.screenshot_bytes.return_value = b"png"
        sender.execute_script.side_effect = [
            value for _ in ("direct", "group") for value in (
                {"attachmentCount": 0, "editableFocus": False},
                {"filename": "icon.png", "naturalWidth": 512, "naturalHeight": 512},
            )
        ]
        journey._attachment_available.return_value = True
        roles: set[str] = set()
        cancel_handles: list[str] = []

        def find(_session: object, predicate: str) -> str:
            if "label == 'Cancel'" not in predicate:
                return "native-element"
            self.assertIn("visible == true", predicate)
            self.assertIn("enabled == true", predicate)
            handle = f"cancel-{len(cancel_handles)}"
            cancel_handles.append(handle)
            return handle

        def activate(handle: str) -> None:
            if handle.startswith("cancel-"):
                self.assertEqual(handle, cancel_handles[-1], "Cancel must use a fresh visible handle")
                self.assertEqual(len(cancel_handles) % 2, 0, "Readiness handles cannot drive cancellation")

        def write(_path: str, _value: bytes, *, media_type: str, role: str) -> object:
            self.assertNotIn(role, roles, "Direct and Group evidence cannot share an immutable role")
            roles.add(role)
            return SimpleNamespace(to_dict=lambda: {"role": role})

        artifacts.write_bytes.side_effect = write
        sender.click_element.side_effect = activate
        with (
            patch.object(gate, "_write_chat_composer_draft"),
            patch.object(gate, "_click_ui"),
            patch.object(gate, "_wait_ui"),
            patch.object(gate, "_find_native_element_or_none", side_effect=find),
            patch.object(gate, "_wait_for_value", side_effect=lambda probe, _: probe()),
            patch.object(gate, "_select_native_photo", return_value={"selectionConfirmed": True}),
            patch.object(gate, "_wait_received_media_message", return_value={
                "messageId": "image-message",
                "attachments": [{
                    "attachmentId": "image-attachment", "filename": "icon.png", "mimeType": "image/png",
                }],
            }),
            patch.object(gate, "_wait_chat_media", return_value={
                "decoded": True, "naturalWidth": 512, "naturalHeight": 512,
            }),
        ):
            for kind in ("direct", "group"):
                gate._run_native_chat_image(
                    artifacts=artifacts, sender_session=sender, receiver_session=receiver,
                    conversation_id=kind, journey_id=f"media-{kind}", journey=journey,
                )
        self.assertEqual(len(roles), 20)
        self.assertEqual(len(cancel_handles), 4)
        for kind in ("direct", "group"):
            self.assertEqual(sum(f"/media-{kind}" in role for role in roles), 10)

    def test_build_identity_must_match_web_rust_and_provisioned_build(
        self,
    ) -> None:
        expected = {
            "schema": "peers-mobile-build-identity",
            "buildId": "build-ios",
            "platform": "ios",
        }
        session = Mock()
        session.call_action.return_value = {
            "identity": dict(expected),
            "embeddedIdentitySha256": "sha256:" + ("a" * 64),
        }

        observed = SimulatorSocialGate._verify_build_identity(
            session,
            expected,
            "installed build",
        )

        self.assertEqual(observed["identity"], expected)
        session.call_action.assert_called_once_with("build.identity")
        session.call_action.return_value = {
            "identity": {**expected, "buildId": "other"},
            "embeddedIdentitySha256": "sha256:" + ("a" * 64),
        }
        with self.assertRaisesRegex(GateError, "provisioned build"):
            SimulatorSocialGate._verify_build_identity(
                session,
                expected,
                "installed build",
            )

    def test_recovery_restore_decision_releases_modal_and_preserves_drafts(self) -> None:
        gate = SimulatorSocialGate("recovery")
        session = Mock()
        drafts = (
            {"kind": "moments", "targetId": "moment", "payloadSha256": "a" * 64},
            {"kind": "chat", "targetId": "conversation", "payloadSha256": "b" * 64},
        )
        restored = False

        def click(selector: str) -> None:
            nonlocal restored
            self.assertEqual(selector, '[data-acceptance-id="recovery-draft-restore-action"]')
            restored = True

        def absent(selector: str) -> bool:
            self.assertTrue(restored, "Chat cannot resume behind the draft decision")
            self.assertEqual(selector, '[data-acceptance-id="recovery-draft-restore"]')
            return True

        session.call_action.side_effect = lambda action: (
            {"states": [{"kind": "draft-restore-pending"}]}
            if action == "recovery.snapshot" else {"drafts": list(drafts)}
        )
        result = DraftRestoration(
            wait=self._bounded_media_wait, visible=lambda _: True,
            click=click, absent=absent, call_action=session.call_action,
        ).restore(drafts)

        self.assertEqual([item.args[0] for item in session.call_action.call_args_list],
                         ["recovery.snapshot", "reliability.snapshot"])
        self.assertEqual(result, {"action": "restore", "durableDraftsPreserved": True})

    def test_recovery_restore_decision_rejects_unclosed_modal_and_lost_drafts(self) -> None:
        gate = SimulatorSocialGate("recovery")
        session = Mock()
        draft = {"kind": "moments", "targetId": "moment", "payloadSha256": "a" * 64}
        session.call_action.side_effect = lambda action: (
            {"states": [{"kind": "draft-restore-pending"}]}
            if action == "recovery.snapshot" else {"drafts": []}
        )
        decision = DraftRestoration(
            wait=self._bounded_media_wait, visible=lambda _: True, click=Mock(),
            absent=Mock(side_effect=GateError("modal still open")), call_action=session.call_action,
        )
        with self.assertRaisesRegex(GateError, "modal still open"):
            decision.restore((draft,))
        session.call_action.assert_called_once_with("recovery.snapshot")
        decision.absent = lambda _: True
        with self.assertRaisesRegex(GateError, "drafts changed identity"):
            decision.restore((draft,))

    def test_recovery_media_waits_for_settled_admission_before_real_send(self) -> None:
        # 执行原 Journey 的发送阶段，不在测试中复制其步骤。
        module = ast.parse(inspect.getsource(inspect.getmodule(SimulatorSocialGate)))
        gate_class = next(node for node in module.body if isinstance(node, ast.ClassDef)
                          and node.name == "SimulatorSocialGate")
        method = next(node for node in gate_class.body if isinstance(node, ast.FunctionDef)
                      and node.name == "_run_recovery_journey")
        start = next(i for i, node in enumerate(method.body)
                     if isinstance(node, ast.Assign)
                     and any(isinstance(target, ast.Name) and target.id == "recovered_text"
                             for target in node.targets))
        end = next(i for i, node in enumerate(method.body)
                   if isinstance(node, ast.FunctionDef) and node.name == "received_media")
        segment = compile(ast.Module(body=method.body[start:end], type_ignores=[]),
                          "<original-recovery-send-phase>", "exec")
        for settles in (True, False):
            with self.subTest(settles=settles):
                clock = [0.0]
                events = []
                snapshot_count = [0]
                session = Mock()

                def action(name: str, payload: object = None) -> object:
                    events.append(name)
                    if name == "messaging.send":
                        return {"messageId": "recovered-text"}
                    if name == "recovery.snapshot":
                        snapshot_count[0] += 1
                        opened = snapshot_count[0] == 1 or (
                            settles and clock[0] not in (0.0, 0.75)
                        )
                        return {"isWriteBlocked": not opened,
                                "writeAdmission": {"open": opened}, "states": []}
                    if name == "social.reconcile":
                        return {}
                    raise AssertionError(f"Unexpected action: {name}")

                def sleep(seconds: float) -> None:
                    clock[0] += seconds

                def click(_session: object, selector: str, _label: str) -> None:
                    self.assertGreaterEqual(clock[0], 2.25)
                    self.assertEqual(events.count("social.reconcile"), 1)
                    self.assertEqual(selector, '[data-action-id="chat.send-message"]')
                    events.append("real-composer-click")

                session.call_action.side_effect = action
                journey = MobileMessagingJourney(
                    timeout_seconds=3.0, monotonic=lambda: clock[0], sleep=sleep,
                )
                namespace = {
                    "self": SimulatorSocialGate("recovery"), "journey": journey,
                    "sender": self._actor("sim-ios", "alice"), "sender_session": session,
                    "receiver_session": Mock(), "conversation_id": "conversation",
                    "journey_id": "test",
                }
                with (
                    patch.object(journey, "wait_for_message", return_value=({}, 0)),
                    patch.object(namespace["self"], "_click_ui", side_effect=click),
                ):
                    if settles:
                        exec(segment, namespace)
                        self.assertEqual(events.count("real-composer-click"), 1)
                    else:
                        with self.assertRaisesRegex(GateError, "did not reopen"):
                            exec(segment, namespace)
                        self.assertNotIn("real-composer-click", events)

    def test_recovery_dispatch_receives_journey_and_build_identity(
        self,
    ) -> None:
        from tooling.acceptance.gates.mobile.recovery_parent_report_test import archive_tail_fixture

        gate = SimulatorSocialGate("recovery")
        artifacts = Artifacts()
        expected_identity = {
            "schema": "peers-mobile-build-identity",
            "buildId": "build-ios",
        }
        sender_session = Mock()
        receiver_session = Mock()
        journey = Mock()
        journey.authenticate.side_effect = [
            {"actor": "alice"},
            {"actor": "bob"},
        ]
        actors = {
            "sim-ios": self._actor("sim-ios", "alice"),
            "sim-ios-peer": self._actor("sim-ios-peer", "bob"),
        }
        manifest = {
            "mobileSimulator": {
                "applications": {
                    "ios": {"buildIdentity": expected_identity},
                },
                "appium": {"serverUrl": "http://127.0.0.1:4723"},
            },
        }

        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "_validate_source_identity",
                return_value={
                    "commit": "a" * 40,
                    "workspaceDigest": "clean",
                },
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "_validate_runtime_identity",
                return_value={"appium": "verified"},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "MobileMessagingJourney",
                return_value=journey,
            ),
            patch.object(gate, "_reject_credentials"),
            patch.object(
                gate,
                "_client_specs",
                return_value=(
                    SimpleNamespace(client_id="sim-ios"),
                    SimpleNamespace(client_id="sim-ios-peer"),
                ),
            ),
            patch.object(
                gate,
                "_start_social_session",
                side_effect=[sender_session, receiver_session],
            ),
            patch.object(
                gate,
                "_verify_build_identity",
                side_effect=[
                    {"identity": expected_identity},
                    {"identity": expected_identity},
                ],
            ),
            patch.object(gate, "_load_actors", return_value=actors),
            patch.object(
                gate,
                "_prepare_actor_identity",
                side_effect=[
                    {"clientId": "sim-ios", "prepared": True},
                    {"clientId": "sim-ios-peer", "prepared": True},
                ],
            ),
            patch.object(
                gate,
                "_run_recovery_journey",
                autospec=True,
                return_value={"scenario": "recovery", "archiveRecovery": archive_tail_fixture()},
            ) as run_recovery,
            patch.object(
                gate,
                "_capture_client",
                return_value={
                    "screenshot": {"path": "screenshot.png"},
                    "dom": {"path": "web-dom.html"},
                },
            ),
        ):
            gate._run_social_journey(artifacts, manifest)

        run_recovery.assert_called_once_with(
            artifacts=artifacts,
            sender_session=sender_session,
            receiver_session=receiver_session,
            sender=actors["sim-ios"],
            receiver=actors["sim-ios-peer"],
            journey=journey,
            journey_id=artifacts.run_id[-12:],
            expected_build_identity=expected_identity,
            source_spec=SimpleNamespace(client_id="sim-ios"),
            resources=manifest["mobileSimulator"],
            server_url="http://127.0.0.1:4723",
        )

    def _patch_social_convergence_dispatch(
        self,
        gate: SimulatorSocialGate,
        journey: Mock,
        actors: dict[str, MessagingActor],
        expected_identity: dict[str, str],
    ):
        sender_session = Mock()
        receiver_session = Mock()
        patches = (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "_validate_source_identity",
                return_value={
                    "commit": "a" * 40,
                    "workspaceDigest": "clean",
                },
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "_validate_runtime_identity",
                return_value={"appium": "verified"},
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "MobileMessagingJourney",
                return_value=journey,
            ),
            patch.object(gate, "_reject_credentials"),
            patch.object(
                gate,
                "_client_specs",
                return_value=(
                    SimpleNamespace(client_id="sim-ios"),
                    SimpleNamespace(client_id="sim-ios-peer"),
                ),
            ),
            patch.object(
                gate,
                "_start_social_session",
                side_effect=[sender_session, receiver_session],
            ),
            patch.object(gate, "_load_actors", return_value=actors),
            patch.object(
                gate,
                "_prepare_actor_identity",
                side_effect=[
                    {"clientId": "sim-ios", "prepared": True},
                    {"clientId": "sim-ios-peer", "prepared": True},
                ],
            ),
            patch.object(
                gate,
                "_capture_client",
                return_value={
                    "screenshot": {"path": "screenshot.png"},
                    "dom": {"path": "web-dom.html"},
                },
            ),
        )
        manifest = {
            "mobileSimulator": {
                "applications": {
                    "ios": {"buildIdentity": expected_identity},
                },
                "appium": {"serverUrl": "http://127.0.0.1:4723"},
            },
        }
        return sender_session, receiver_session, manifest, patches

    def test_social_convergence_dispatches_peer_only_and_accepts_local_scope(
        self,
    ) -> None:
        gate = SimulatorSocialGate("social-convergence")
        artifacts = Artifacts()
        expected_identity = {
            "schema": "peers-mobile-build-identity",
            "buildId": "build-ios",
        }
        actors = {
            "sim-ios": self._actor("sim-ios", "alice"),
            "sim-ios-peer": self._actor("sim-ios-peer", "bob"),
        }
        journey = Mock()
        journey.authenticate.side_effect = [
            {"actor": "alice"},
            {"actor": "bob"},
        ]
        journey.run_social_convergence.return_value = {
            "scenario": "social-convergence",
            "directScope": "local",
        }
        sender_session, receiver_session, manifest, patches = (
            self._patch_social_convergence_dispatch(
                gate, journey, actors, expected_identity
            )
        )

        with contextlib.ExitStack() as stack:
            for manager in patches:
                stack.enter_context(manager)
            gate._run_social_journey(artifacts, manifest)

        journey.run_social_convergence.assert_called_once_with(
            sender_session=sender_session,
            receiver_session=receiver_session,
            sender=actors["sim-ios"],
            receiver=actors["sim-ios-peer"],
            journey_id=artifacts.run_id[-12:],
        )

    def test_social_convergence_rejects_federation_scope(self) -> None:
        gate = SimulatorSocialGate("social-convergence")
        artifacts = Artifacts()
        expected_identity = {
            "schema": "peers-mobile-build-identity",
            "buildId": "build-ios",
        }
        actors = {
            "sim-ios": self._actor("sim-ios", "alice"),
            "sim-ios-peer": self._actor("sim-ios-peer", "bob"),
        }
        journey = Mock()
        journey.authenticate.side_effect = [
            {"actor": "alice"},
            {"actor": "bob"},
        ]
        journey.run_social_convergence.return_value = {
            "scenario": "social-convergence",
            "directScope": "federation",
        }
        _, _, manifest, patches = self._patch_social_convergence_dispatch(
            gate, journey, actors, expected_identity
        )

        with contextlib.ExitStack() as stack:
            for manager in patches:
                stack.enter_context(manager)
            with self.assertRaises(GateError):
                gate._run_social_journey(artifacts, manifest)

        journey.run_social_convergence.assert_called_once()

    def test_retained_actor_identity_is_prepared_without_exposing_seed(
        self,
    ) -> None:
        actor = self._actor("sim-ios", "alice")
        session = Mock(client_id=actor.client_id, session_id="owned-session")
        gate = SimulatorSocialGate("chat")
        gate.capability_client = Mock()
        gate.capability_client.invoke.return_value = {"prepared": True}
        result = gate._prepare_actor_identity(session, actor.role)
        gate.capability_client.invoke.assert_called_once_with(
            "mobile.social.actor-identity",
            "prepare",
            {
                "clientId": "sim-ios",
                "sessionId": "owned-session",
                "role": "alice",
            },
            timeout_seconds=180,
        )
        session.call_action.assert_not_called()
        self.assertEqual(
            result,
            {
                "clientId": "sim-ios",
                "devicePolicy": "persistent-acceptance",
                "prepared": True,
            },
        )
        self.assertNotIn("seedBase64", result)
        self.assertNotIn("storageKey", result)

    def test_every_same_station_scenario_declares_retained_identity(self) -> None:
        from tooling.acceptance.core import REPO_ROOT

        catalog = json.loads((REPO_ROOT / "tooling/acceptance/gates.yaml").read_text())
        for scenario, gate_id in SCENARIO_GATES.items():
            with self.subTest(scenario=scenario):
                gate = catalog["gates"][gate_id]
                expected = ["mobile.social.actor-identity"]
                if scenario == "recovery":
                    expected.append("mobile.station-outage")
                    expected.append("mobile.simulator.appium-session")
                self.assertEqual(gate["ephemeralCapabilities"], expected)
                self.assertEqual(
                    gate["argv"][:3],
                    ["python3", "-m", "tooling.acceptance.gates.mobile.simulator_social_entry"],
                )

    def test_original_entry_preserves_checks_before_native_journey(self) -> None:
        from tooling.acceptance.gates.mobile.simulator_social_entry import main

        module = "tooling.acceptance.gates.mobile.simulator_social_entry."
        with (
            patch("sys.argv", [
                "simulator-social-entry", "--scenario", "storage-retention",
                "--check-command", "cargo test retention --offline",
                "--check-command", "python3 -m unittest contract",
            ]),
            patch(module + "subprocess.run", return_value=SimpleNamespace(returncode=0)) as run,
            patch(module + "SimulatorSocialGate") as factory,
        ):
            factory.return_value.execute.return_value = 0
            self.assertEqual(main(), 0)
        self.assertEqual(
            [call.args[0] for call in run.call_args_list],
            [
                ["cargo", "test", "retention", "--offline"],
                ["python3", "-m", "unittest", "contract"],
            ],
        )
        factory.assert_called_once_with("storage-retention")

    def test_original_entry_stops_before_native_on_contract_failure(self) -> None:
        from tooling.acceptance.gates.mobile.simulator_social_entry import main

        module = "tooling.acceptance.gates.mobile.simulator_social_entry."
        with (
            patch("sys.argv", [
                "simulator-social-entry", "--scenario", "storage-retention",
                "--check-command", "cargo test retention --offline",
                "--check-command", "python3 -m unittest contract",
            ]),
            patch(module + "subprocess.run", return_value=SimpleNamespace(returncode=9)) as run,
            patch(module + "SimulatorSocialGate") as factory,
        ):
            self.assertEqual(main(), 9)
        run.assert_called_once()
        factory.assert_not_called()

    def test_recovery_command_diagnostics_distinguish_identity_and_state(
        self,
    ) -> None:
        gate = SimulatorSocialGate("recovery")
        with self.assertRaisesRegex(
            GateError,
            "missing from durable snapshot",
        ):
            gate._require_command(
                {"commands": []},
                "command-1",
                "a" * 64,
                {"unknown-outcome"},
            )
        with self.assertRaisesRegex(
            GateError,
            "payload identity changed",
        ):
            gate._require_command(
                {
                    "commands": [{
                        "commandId": "command-1",
                        "payloadSha256": "b" * 64,
                        "state": "unknown-outcome",
                    }],
                },
                "command-1",
                "a" * 64,
                {"unknown-outcome"},
            )
        with self.assertRaisesRegex(
            GateError,
            "state left the expected recovery set: committed",
        ):
            gate._require_command(
                {
                    "commands": [{
                        "commandId": "command-1",
                        "payloadSha256": "a" * 64,
                        "state": "committed",
                    }],
                },
                "command-1",
                "a" * 64,
                {"unknown-outcome"},
            )

    def test_reliability_snapshot_waits_for_command_runtime_scope(
        self,
    ) -> None:
        session = Mock()
        session.call_action.side_effect = [
            DriverError("acceptance.mobile.reliabilityScopeUnavailable"),
            {
                "runtime": {"active": True},
                "commands": [],
                "drafts": [],
                "checkpoints": [],
            },
        ]

        result = SimulatorSocialGate(
            "recovery"
        )._wait_for_reliability_snapshot(
            session,
            "restored reliability snapshot",
        )

        self.assertEqual(result["runtime"], {"active": True})
        self.assertEqual(session.call_action.call_count, 2)

    def test_recovery_waits_for_actor_device_enrollment(
        self,
    ) -> None:
        actor = self._actor("sim-ios", "alice")
        session = Mock()
        session.call_action.side_effect = [
            {
                "actorPtid": actor.ptid,
                "deviceId": "device-alice",
                "active": False,
            },
            {
                "actorPtid": actor.ptid,
                "deviceId": "device-alice",
                "active": True,
            },
        ]

        result = SimulatorSocialGate("recovery")._wait_for_enrolled_device(
            session,
            actor,
            "recovery device enrollment",
        )

        self.assertTrue(result["active"])
        self.assertEqual(result["actorPtid"], actor.ptid)
        self.assertEqual(session.call_action.call_count, 2)

    def test_device_enrollment_timeout_reports_deferred_runtime_ids(
        self,
    ) -> None:
        actor = self._actor("sim-ios", "alice")
        session = Mock()
        session.call_action.return_value = {
            "states": [{
                "kind": "deferred-capability",
                "detail": {"runtimeIds": ["messaging", "command"]},
            }],
        }
        gate = SimulatorSocialGate("recovery")

        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "time.monotonic",
                side_effect=[0.0, 31.0],
            ),
            self.assertRaisesRegex(
                GateError,
                r"recoveryStates=deferred-capability\(command,messaging\)",
            ),
        ):
            gate._wait_for_enrolled_device(
                session,
                actor,
                "recovery device enrollment",
            )

    def test_runtime_graph_readiness_rejects_failed_runtime(
        self,
    ) -> None:
        session = Mock()
        session.call_action.return_value = {
            "generation": 3,
            "phase": "ACTIVE",
            "runtimes": [
                {"id": "session", "status": "ready"},
                {"id": "native-event-bridge", "status": "failed"},
            ],
            "runtimeErrors": [{
                "runtimeId": "native-event-bridge",
                "error": "native bridge unavailable",
            }],
        }

        with self.assertRaisesRegex(
            GateError,
            "runtime graph failed: native-event-bridge",
        ):
            SimulatorSocialGate("recovery")._require_runtime_graph_ready(
                session,
                "normal process restart",
            )

    def test_ios_process_restart_distinguishes_terminate_and_sigkill(
        self,
    ) -> None:
        class Session:
            platform = "ios"
            device = SimpleNamespace(identifier="simulator-id")
            build = SimpleNamespace(
                application_id="com.peers.touch.mobile"
            )

            def __init__(self, before_pid: int, after_pid: int) -> None:
                self.pids = [before_pid, after_pid]
                self.scripts: list[tuple[str, object]] = []
                self.required_actions: list[str] = []

            def switch_to_native(self) -> None:
                return None

            def execute_script(
                self,
                script: str,
                payload: object = None,
            ) -> object:
                self.scripts.append((script, payload))
                if script == "mobile: activeAppInfo":
                    return {"pid": self.pids.pop(0)}
                return None

            def reconnect_after_runtime_relaunch(self) -> None:
                return None

            def wait_for_ready(self) -> None:
                return None

            def switch_to_app_webview(self) -> None:
                return None

            def require_harness(self, actions: list[str]) -> None:
                self.required_actions = actions

        normal = Session(101, 102)
        forced = Session(201, 202)
        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "time.sleep",
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "os.kill",
            ) as kill,
        ):
            normal_result = SimulatorSocialGate._restart_ios_application(
                normal,
                force_kill=False,
            )
            forced_result = SimulatorSocialGate._restart_ios_application(
                forced,
                force_kill=True,
            )

        self.assertEqual(normal_result["mode"], "terminate")
        self.assertEqual(forced_result["mode"], "sigkill")
        self.assertEqual(forced_result["signal"], "SIGKILL")
        self.assertIn(
            (
                "mobile: terminateApp",
                {"bundleId": "com.peers.touch.mobile"},
            ),
            normal.scripts,
        )
        kill.assert_called_once_with(201, signal.SIGKILL)
        self.assertEqual(
            forced.required_actions,
            list(RECOVERY_RELAUNCH_ACTIONS),
        )

    def test_route_renewal_crosses_prior_expiry_without_generation_change(
        self,
    ) -> None:
        before = {
            "activeStationPeerId": "station-1",
            "entries": [{
                "stationPeerId": "station-1",
                "activeRouteId": "route-1",
                "routeRevision": 4,
                "routes": [{
                    "routeId": "route-1",
                    "routeGeneration": 7,
                    "attestationExpiresAtUnixMs": 2_000,
                    "health": "available",
                }],
            }],
        }
        after = {
            "activeStationPeerId": "station-1",
            "entries": [{
                "stationPeerId": "station-1",
                "activeRouteId": "route-1",
                "routeRevision": 4,
                "routes": [{
                    "routeId": "route-1",
                    "routeGeneration": 7,
                    "attestationExpiresAtUnixMs": 8_000,
                    "health": "available",
                }],
            }],
        }
        session = Mock()
        session.call_action.side_effect = [before, after]
        gate = SimulatorSocialGate("recovery")
        with (
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "time.time",
                side_effect=[1.0, 3.0],
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "time.monotonic",
                side_effect=[0.0, 1.0, 2.0],
            ),
        ):
            result = gate._await_route_attestation_renewal(session)

        self.assertTrue(result["crossedPriorExpiry"])
        self.assertEqual(result["routeGeneration"], 7)
        # Same-route renewal preserves routeRevision by contract; only the
        # attestation expiry advances while route identity stays stable.
        self.assertEqual(result["beforeRouteRevision"], 4)
        self.assertEqual(result["afterRouteRevision"], 4)
        self.assertTrue(result["routeRevisionStable"])
        observations = result["routeObservations"]
        self.assertTrue(observations)
        self.assertEqual(observations[0]["routeRevision"], 4)
        self.assertEqual(observations[-1]["routeRevision"], 4)
        self.assertIn(
            "attestationExpiresAtUnixMs", observations[0]
        )

    def test_route_retry_after_outage_returns_control_when_present(self) -> None:
        gate = SimulatorSocialGate("recovery")
        session = Mock()
        with (
            patch.object(
                gate,
                "_find_element_or_none",
                return_value="retry-element",
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"
            ),
        ):
            element = gate._find_route_retry_after_outage(session)
        self.assertEqual(element, "retry-element")
        session.call_action.assert_not_called()

    def test_route_retry_after_outage_accepts_auto_recovery(self) -> None:
        gate = SimulatorSocialGate("recovery")
        session = Mock()
        session.call_action.return_value = {
            "phase": "ACTIVE",
            "runtimes": [
                {"id": "station", "status": "ready"},
                {"id": "messaging", "status": "ready"},
            ],
        }
        monotonic = iter([0.0, 31.0])
        with (
            patch.object(
                gate, "_find_element_or_none", return_value=None
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "time.monotonic",
                side_effect=lambda: next(monotonic),
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"
            ),
        ):
            self.assertIsNone(
                gate._find_route_retry_after_outage(session)
            )

    def test_route_retry_after_outage_fails_when_not_recovered(self) -> None:
        gate = SimulatorSocialGate("recovery")
        session = Mock()
        session.call_action.return_value = {
            "phase": "ACTIVE",
            "runtimes": [
                {"id": "station", "status": "failed"},
            ],
        }
        monotonic = iter([0.0, 31.0])
        with (
            patch.object(
                gate, "_find_element_or_none", return_value=None
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e."
                "time.monotonic",
                side_effect=lambda: next(monotonic),
            ),
            patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"
            ),
            self.assertRaises(GateError),
        ):
            gate._find_route_retry_after_outage(session)

    def test_station_outage_restores_same_source_bound_container(
        self,
    ) -> None:
        stopped = {
            "stopped": True,
            "deploymentEnvironment": "profile-three",
            "runtimeOwner": "docker-compose:test/station",
            "containerId": "station-container",
            "beforeProcessIds": [101],
            "sourceCommit": "a" * 40,
            "buildCommit": "a" * 40,
        }
        restored = {
            "restored": True,
            "deploymentEnvironment": "profile-three",
            "runtimeOwner": "docker-compose:test/station",
            "containerId": "station-container",
            "beforeProcessIds": [101],
            "afterProcessIds": [202],
            "sourceCommit": "a" * 40,
            "buildCommit": "a" * 40,
        }
        capability = Mock()
        capability.invoke.side_effect = [{"prepared": True}, stopped, restored]
        outage_observed: list[str] = []
        gate = SimulatorSocialGate("recovery")

        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e."
            "EphemeralGateClient.from_environment",
            return_value=capability,
        ) as bind:
            gate._prepare_actor_identity(
                Mock(client_id="sim-ios", session_id="owned-session"), "alice",
            )
            result = gate._restart_source_bound_station(
                during_outage=lambda: outage_observed.append("stopped"),
            )

        bind.assert_called_once_with()
        self.assertEqual(outage_observed, ["stopped"])
        self.assertEqual(result["beforeProcessIds"], [101])
        self.assertEqual(result["afterProcessIds"], [202])
        self.assertEqual(capability.invoke.call_count, 3)
        capability.close.assert_not_called()
        self.assertIs(gate.capability_client, capability)

    def test_recovery_ui_uses_restart_and_authoritative_draft_readback(
        self,
    ) -> None:
        draft = {
            "kind": "chat",
            "targetId": "recovery-ui-run",
            "payloadSha256": "a" * 64,
        }

        class Session:
            def call_action(
                self,
                action: str,
                _payload: object = None,
            ) -> object:
                if action == "reliability.draft.write":
                    return draft
                if action == "lifecycle.restart":
                    return {"requested": True, "scope": "webview"}
                if action == "recovery.snapshot":
                    return {
                        "states": [{
                            "kind": "draft-restore-pending",
                            "actions": ["restore", "discard"],
                        }],
                    }
                if action == "reliability.snapshot":
                    return {
                        "runtime": {},
                        "commands": [],
                        "drafts": [draft],
                        "checkpoints": [],
                    }
                raise AssertionError(action)

        result = SimulatorSocialGate(
            "recovery-ui"
        )._run_recovery_ui_journey(
            session=Session(),
            journey_id="run",
        )

        self.assertEqual(result["visibleState"], "draft-restore-pending")
        self.assertEqual(result["actions"], ["restore", "discard"])

    def test_ios_waits_for_durable_moment_draft_before_restart(self) -> None:
        source = inspect.getsource(
            SimulatorSocialGate._run_ios_recovery_lifecycle
        )

        self.assertIn('"data-draft-persisted"', source)
        self.assertIn('"true"', source)
        restart = source.index('"lifecycle.restart"')
        restore = source.index('"recovery-draft-restore-action"')
        renavigate = source.index("open_mobile_moments_feed", restore)
        reopen = source.index('"social-composer-open"', restore)
        restored_text = source.index('"Restored Moment draft"')
        self.assertLess(restart, restore)
        self.assertLess(restore, renavigate)
        self.assertLess(renavigate, reopen)
        self.assertLess(reopen, restored_text)
        self.assertNotIn("time.sleep", source)

    def test_storage_cache_cleanup_requires_physical_release_and_preserves_draft(
        self,
    ) -> None:
        draft = {
            "kind": "chat",
            "targetId": "storage-run-draft",
            "payloadSha256": "c" * 64,
        }

        class Session:
            def __init__(self) -> None:
                self.refresh_attempts = 0
                self.snapshots = [
                    {
                        "physicalTotalBytes": 3_000_000,
                        "cacheBytes": 2_100_000,
                        "confirmVisible": False,
                        "resultState": "",
                        "releasedBytes": 0,
                    },
                    {
                        "physicalTotalBytes": 3_000_000,
                        "cacheBytes": 2_100_000,
                        "confirmVisible": True,
                        "resultState": "",
                        "releasedBytes": 0,
                    },
                    {
                        "physicalTotalBytes": 800_000,
                        "cacheBytes": 0,
                        "confirmVisible": False,
                        "resultState": "succeeded",
                        "releasedBytes": 2_200_000,
                    },
                ]

            def call_action(
                self,
                action: str,
                _payload: object = None,
            ) -> object:
                if action == "storage.cache.seed":
                    return {"sizeBytes": 2 * 1024 * 1024}
                if action == "reliability.draft.write":
                    return draft
                if action == "reliability.draft.read":
                    return [draft]
                if action == "reliability.draft.action":
                    return {"drafts": []}
                if action == "getRealtimeDevice":
                    return {
                        "actorPtid": "ptid:alice",
                        "deviceId": "device-one",
                        "active": True,
                    }
                if action == "navigation.apply":
                    return {}
                raise AssertionError(action)

            def execute_script(self, script: str) -> object:
                if "data-chat-storage-refresh" in script:
                    self.refresh_attempts += 1
                    return self.refresh_attempts >= 3
                if "data-chat-storage-summary" in script:
                    return self.snapshots.pop(0)
                return True

        session = Session()
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep",
        ):
            result = SimulatorSocialGate(
                "storage-cache-cleanup"
            )._run_storage_cache_cleanup_journey(
                session=session,
                journey_id="run",
            )

        self.assertEqual(session.refresh_attempts, 3)
        self.assertEqual(result["releasedBytes"], 2_200_000)
        self.assertTrue(result["draftPreserved"])
        self.assertTrue(result["messagingIdentityPreserved"])
        self.assertTrue(result["confirmationObserved"])

    def test_storage_conversation_clear_requires_reclaim_and_restart_absence(
        self,
    ) -> None:
        fixture = {
            "conversationId": "conversation-clear",
            "messageId": "message-clear",
        }

        class Session:
            def __init__(self) -> None:
                self.projection_reads = 0
                self.snapshots = [
                    {
                        "physicalTotalBytes": 4_000_000,
                        "messageBytes": 2_100_000,
                        "conversationIds": ["conversation-clear"],
                    },
                    {
                        "physicalTotalBytes": 1_500_000,
                        "messageBytes": 0,
                        "conversationIds": [],
                    },
                ]

            def call_action(self, action: str, payload: object = None) -> object:
                if action == "storage.conversation-clear.seed":
                    return fixture
                if action == "getRealtimeDevice":
                    return {
                        "actorPtid": "ptid:alice",
                        "deviceId": "device-one",
                        "active": True,
                    }
                if action in {"navigation.apply", "messaging.reconcile"}:
                    return {}
                if action == "messaging.projection.read":
                    self.projection_reads += 1
                    messages = (
                        [{"messageId": "message-clear"}]
                        if self.projection_reads == 1
                        else []
                    )
                    return {
                        "messages": {"conversation-clear": messages},
                    }
                if action == "messaging.search":
                    return []
                if action == "lifecycle.restart":
                    return {"requested": True, "scope": "webview"}
                raise AssertionError((action, payload))

            def execute_script(self, script: str) -> object:
                if "data-chat-storage-summary" in script:
                    return self.snapshots.pop(0)
                if "data-chat-conversation-clear-result" in script:
                    return {"releasedBytes": 2_500_000}
                return True

        session = Session()
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep",
        ):
            result = SimulatorSocialGate(
                "storage-conversation-clear"
            )._run_storage_conversation_clear_journey(
                session=session,
                journey_id="run",
            )

        self.assertEqual(result["releasedBytes"], 2_500_000)
        self.assertTrue(result["plaintextAbsent"])
        self.assertTrue(result["searchEntryAbsent"])
        self.assertTrue(result["restartStable"])
        self.assertTrue(result["messagingIdentityPreserved"])

    def test_storage_batch_clear_requires_two_selected_restart_stable_items(
        self,
    ) -> None:
        fixtures = [
            {
                "conversationId": f"conversation-clear-{suffix}",
                "messageId": f"message-clear-{suffix}",
            }
            for suffix in ("a", "b", "c", "d", "e", "f", "g")
        ]

        class Session:
            def __init__(self) -> None:
                self.seed_index = 0
                self.success_result_index = 0
                self.progress_index = 0
                self.search_query = ""
                self.selected: set[str] = set()
                self.snapshots = [
                    {
                        "physicalTotalBytes": 10_000_000,
                        "messageBytes": 6_300_000,
                        "conversationIds": [
                            "conversation-clear-a",
                            "conversation-clear-b",
                            "conversation-clear-c",
                        ],
                        "conversationReclaimableBytes": {
                            "conversation-clear-a": 2_100_000,
                            "conversation-clear-b": 2_100_000,
                            "conversation-clear-c": 2_100_000,
                        },
                    },
                    {
                        "physicalTotalBytes": 8_000_000,
                        "messageBytes": 6_300_000,
                        "conversationIds": [
                            "conversation-clear-c",
                            "conversation-clear-d",
                            "conversation-clear-e",
                        ],
                        "conversationReclaimableBytes": {
                            "conversation-clear-c": 2_100_000,
                            "conversation-clear-d": 2_100_000,
                            "conversation-clear-e": 2_100_000,
                        },
                    },
                    {
                        "physicalTotalBytes": 6_000_000,
                        "messageBytes": 6_300_000,
                        "conversationIds": [
                            "conversation-clear-c",
                            "conversation-clear-f",
                            "conversation-clear-g",
                        ],
                        "conversationReclaimableBytes": {
                            "conversation-clear-c": 2_100_000,
                            "conversation-clear-f": 2_100_000,
                            "conversation-clear-g": 2_100_000,
                        },
                    },
                    {
                        "physicalTotalBytes": 4_000_000,
                        "messageBytes": 4_200_000,
                        "conversationIds": [
                            "conversation-clear-c",
                            "conversation-clear-f",
                            "conversation-clear-g",
                        ],
                        "conversationReclaimableBytes": {
                            "conversation-clear-c": 2_100_000,
                            "conversation-clear-f": 0,
                            "conversation-clear-g": 2_100_000,
                        },
                    },
                    {
                        "physicalTotalBytes": 3_000_000,
                        "messageBytes": 2_100_000,
                        "conversationIds": ["conversation-clear-c"],
                        "conversationReclaimableBytes": {
                            "conversation-clear-c": 2_100_000,
                        },
                    },
                ]

            def call_action(self, action: str, payload: object = None) -> object:
                if action == "storage.conversation-clear.seed":
                    fixture = fixtures[self.seed_index]
                    self.seed_index += 1
                    return fixture
                if action == "getRealtimeDevice":
                    return {
                        "actorPtid": "ptid:alice",
                        "deviceId": "device-one",
                        "active": True,
                    }
                if action in {
                    "navigation.apply",
                    "messaging.reconcile",
                }:
                    return {}
                if action == "storage.batch.scenario":
                    return {"configured": True}
                if action == "messaging.projection.read":
                    conversation_id = payload["conversationId"]
                    messages = (
                        [{"messageId": "message-clear-c"}]
                        if conversation_id == "conversation-clear-c"
                        else []
                    )
                    return {"messages": {conversation_id: messages}}
                if action == "messaging.search":
                    return (
                        [{"messageId": "message-clear-c"}]
                        if payload["conversationId"] == "conversation-clear-c"
                        else []
                    )
                if action == "lifecycle.restart":
                    return {"requested": True, "scope": "webview"}
                raise AssertionError((action, payload))

            def execute_script(self, script: str, *args: object) -> object:
                if "actions: Boolean" in script:
                    return {
                        "actions": False,
                        "result": False,
                        "summary": False,
                    }
                if "data-chat-storage-summary" in script:
                    return self.snapshots.pop(0)
                if (
                    "data-chat-storage-search" in script
                    and "dispatchEvent" in script
                ):
                    self.search_query = str(args[0])
                    return True
                if (
                    "data-chat-storage-batch-select-all" in script
                    and "checkbox.click()" in script
                ):
                    self.selected.add("conversation-clear-a")
                    return True
                if "visibleIds:" in script:
                    visible_ids = (
                        ["conversation-clear-a"]
                        if self.search_query
                        else [
                            "conversation-clear-a",
                            "conversation-clear-b",
                            "conversation-clear-c",
                        ]
                    )
                    return {
                        "visibleIds": visible_ids,
                        "selectedIds": [
                            conversation_id
                            for conversation_id in visible_ids
                            if conversation_id in self.selected
                        ],
                        "additionalSelected": (
                            "conversation-clear-b" in self.selected
                        ),
                        "controlSelected": (
                            "conversation-clear-c" in self.selected
                        ),
                        "clearEnabled": bool(self.selected),
                    }
                if "data-chat-storage-batch-result" in script:
                    status = args[0]
                    if status == "partial_failure":
                        self.selected = {"conversation-clear-e"}
                        return {
                            "succeeded": 1,
                            "failed": 1,
                            "releasedBytes": 2_100_000,
                            "retryVisible": True,
                            "selected": ["conversation-clear-e"],
                        }
                    succeeded = (2, 1, 1)[self.success_result_index]
                    self.success_result_index += 1
                    self.selected = set()
                    return {
                        "succeeded": succeeded,
                        "failed": 0,
                        "releasedBytes": 4_200_000,
                        "retryVisible": False,
                        "selected": [],
                    }
                if "return window.__PT_CHAT_STORAGE_BATCH_PROGRESS__" in script:
                    values = (
                        [{"completed": 0, "total": 2, "text": "0 / 2"}],
                        [{"completed": 1, "total": 2, "text": "1 / 2"}],
                        [{"completed": 1, "total": 2, "text": "1 / 2"}],
                    )[self.progress_index]
                    self.progress_index += 1
                    return values
                if "data-chat-storage-batch-confirm" in script:
                    selected_count = len(self.selected)
                    return {
                        "estimatedBytes": 4_200_000,
                        "selectedCount": selected_count,
                        "scope": "current-device",
                        "text": f"Clear {selected_count} on this device",
                    }
                if "checkbox.click()" in script and args:
                    self.selected.add(str(args[0]))
                    return True
                if "data-chat-storage-selected" in script:
                    if args:
                        return str(args[0]) in self.selected
                    return sorted(self.selected)
                if "data-chat-storage-batch-manage" in script:
                    self.search_query = ""
                    self.selected = set()
                return True

        session = Session()
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep",
        ):
            result = SimulatorSocialGate(
                "storage-batch-clear"
            )._run_storage_batch_clear_journey(
                session=session,
                journey_id="run",
            )

        self.assertEqual(len(result["conversationIds"]), 6)
        self.assertEqual(result["succeeded"], 2)
        self.assertEqual(result["failed"], 0)
        self.assertEqual(result["releasedBytes"], 4_200_000)
        self.assertEqual(result["estimatedReclaimableBytes"], 4_200_000)
        self.assertEqual(
            result["filteredSelection"]["filteredVisibleIds"],
            ["conversation-clear-a"],
        )
        self.assertEqual(
            result["filteredSelection"]["selectedAfterQueryClear"],
            ["conversation-clear-a"],
        )
        self.assertEqual(
            set(result["filteredSelection"]["selectedIds"]),
            {"conversation-clear-a", "conversation-clear-b"},
        )
        self.assertFalse(result["filteredSelection"]["controlSelected"])
        self.assertEqual(
            result["unselectedControl"]["afterRestart"]["messageId"],
            "message-clear-c",
        )
        self.assertTrue(result["unselectedPreserved"])
        self.assertEqual(result["partialFailure"]["failed"], 1)
        self.assertEqual(result["partialRetry"]["succeeded"], 1)
        self.assertEqual(result["scopeChange"]["completed"], 1)
        self.assertEqual(
            result["scopeChange"]["remainingConversationIds"],
            ["conversation-clear-g"],
        )
        self.assertTrue(result["restartStable"])
        self.assertTrue(result["messagingIdentityPreserved"])

    def test_storage_retention_journey_requires_prune_protection_and_restart(self) -> None:
        fixture = {
            "conversationId": "conversation-retention",
            "prunedMessageId": "message-pruned",
            "protectedMessageId": "message-protected",
            "recentMessageId": "message-recent",
        }

        class Session:
            def __init__(self) -> None:
                self.snapshots = [
                    {
                        "physicalTotalBytes": 4_000_000,
                        "messageBytes": 2_100_000,
                        "conversationIds": ["conversation-retention"],
                    },
                    {
                        "physicalTotalBytes": 1_500_000,
                        "retentionPreset": "4",
                        "retentionResultState": "succeeded",
                        "retentionReleasedBytes": 2_500_000,
                    },
                    {
                        "physicalTotalBytes": 1_500_000,
                        "retentionPreset": "4",
                    },
                ]

            def call_action(self, action: str, payload: object = None) -> object:
                if action == "storage.retention.seed":
                    return fixture
                if action == "getRealtimeDevice":
                    return {
                        "actorPtid": "ptid:alice",
                        "deviceId": "device-one",
                        "active": True,
                    }
                if action == "navigation.apply":
                    return {}
                if action == "lifecycle.restart":
                    return {"requested": True, "scope": "webview"}
                if action == "messaging.projection.read":
                    return {
                        "messages": {
                            "conversation-retention": [
                                {"messageId": "message-protected"},
                                {"messageId": "message-recent"},
                            ]
                        }
                    }
                raise AssertionError(action)

            def execute_script(self, script: str) -> object:
                if "data-chat-storage-summary" in script:
                    return self.snapshots.pop(0)
                return True

        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep",
        ):
            result = SimulatorSocialGate(
                "storage-retention"
            )._run_storage_retention_journey(
                session=Session(),
                journey_id="run",
            )

        self.assertEqual(result["retentionPreset"], "4")
        self.assertEqual(result["releasedBytes"], 2_500_000)
        self.assertTrue(result["prunedMessageAbsent"])
        self.assertTrue(result["protectedMessagePreserved"])
        self.assertTrue(result["recentMessagePreserved"])
        self.assertTrue(result["restartStable"])

    def test_moments_journey_requires_receiver_and_rollback_readback(
        self,
    ) -> None:
        draft = {
            "kind": "moment",
            "targetId": "moment-compose-run",
            "payloadSha256": "b" * 64,
        }

        steps: list[str] = []

        class SenderSession:
            publication_state = "PUBLISHED"

            def call_action(
                self,
                action: str,
                payload: object = None,
            ) -> object:
                if action == "moments.publish":
                    if not isinstance(payload, dict) or payload.get("audience") != {
                        "kind": "CUSTOM_ALLOW", "actorPtids": ["ptid:bob"],
                    }:
                        raise AssertionError(("private audience", payload))
                    return {
                        "postId": "post-1",
                        "authorPtid": "ptid:alice",
                        "text": "mobile-moment-run",
                    }
                if action == "moments.comment":
                    steps.append("author-reply")
                    return {"commentId": "reply-1"}
                if action == "moments.private.publishText":
                    assert isinstance(payload, dict)
                    return {"postId": payload["draftId"], "state": self.publication_state}
                if action == "reliability.draft.write":
                    return draft
                if action == "lifecycle.restart":
                    return {"requested": True, "scope": "webview"}
                if action == "reliability.draft.read":
                    return [draft]
                if action == "reliability.draft.action":
                    return {"drafts": []}
                raise AssertionError((action, payload))

        class ReceiverSession:
            comment_state = "COMMENT_POSTED"
            duplicate_comments = False

            def __init__(self) -> None:
                self.mention_payloads: list[dict[str, object]] = []

            def call_action(
                self,
                action: str,
                payload: object = None,
            ) -> object:
                if action == "moments.feed.read":
                    return {
                        "posts": [{
                            "postId": "post-1",
                            "authorPtid": "ptid:alice",
                            "text": "mobile-moment-run",
                        }]
                    }
                if action == "moments.react":
                    if isinstance(payload, dict) and payload.get("active"):
                        return [{
                            "kind": 1,
                            "count": "1",
                            "reactedByViewer": True,
                        }]
                    return []
                if action == "moments.comment":
                    steps.append("viewer-comment")
                    return {"commentId": "comment-1"}
                if action == "moments.comments.read":
                    return [
                        {"commentId": "comment-1"},
                        {"commentId": "reply-1"},
                    ]
                if action == "moments.private.readText":
                    assert isinstance(payload, dict)
                    return {"postId": payload["postId"], "state": "CONTENT_READY"}
                if action == "moments.private.comment.submit":
                    assert isinstance(payload, dict)
                    self.mention_payloads.append(payload)
                    return {
                        "commentId": "mention-1" if self.duplicate_comments else payload["draftId"],
                        "state": self.comment_state, "mentionCount": 1,
                    }
                raise AssertionError((action, payload))

        sender = MessagingActor(
            client_id="sim-ios",
            role="alice",
            station_url="https://primary.example",
            station_peer_id="station-primary",
            ptid="ptid:alice",
            account_ref="station-account:alice@p.t",
            federated_handle="@alice@primary",
            federation_id="federation-1",
        )
        receiver = MessagingActor(
            client_id="sim-ios-peer",
            role="bob",
            station_url="https://secondary.example",
            station_peer_id="station-secondary",
            ptid="ptid:bob",
            account_ref="station-account:bob@p.t",
            federated_handle="@bob@secondary",
            federation_id="federation-1",
        )

        gate = SimulatorSocialGate("moments")
        sender_session = SenderSession()
        receiver_session = ReceiverSession()
        journey = Mock(spec=MobileMessagingJourney)
        journey.ensure_accepted_relationship.side_effect = (
            lambda *_args, **_kwargs: steps.append("relationship-accepted")
        )
        journey.call_write_action.side_effect = (
            lambda session, _client_id, action, payload, _label:
            session.call_action(action, payload)
        )
        notification_ui = {"read": {"unread": False}, "delete": {"ownerRowAbsent": True}}
        with (
            patch.object(gate, "_prepare_private_keys", return_value={
                "endpointPrekeysAvailable": 16, "recoveryPrekeysAvailable": 4,
            }) as prepare,
            patch.object(gate, "_run_notification_ui", return_value=notification_ui) as notification,
        ):
            result = gate._run_moments_journey(
                sender_session=sender_session, receiver_session=receiver_session,
                sender=sender, receiver=receiver, journey=journey, journey_id="run",
            )
            self.assertEqual(prepare.call_count, 2)
            self.assertEqual(result["audience"], "CUSTOM_ALLOW")
            self.assertEqual(steps, ["viewer-comment", "relationship-accepted", "author-reply"])
            journey.ensure_accepted_relationship.assert_called_once_with(
                sender_session, receiver_session, sender=sender, receiver=receiver,
                federation_id=sender.federation_id,
            )
            notification.assert_called_once_with(
                sender_session, comment_id="mention-run-30", post_id="notification-run-2",
                expected_comment_ids={f"mention-run-{index}" for index in range(31)},
            )
            self.assertEqual(result["notificationUi"], notification_ui)
            self.assertEqual(journey.call_write_action.call_count, 33)
            self.assertEqual(len(receiver_session.mention_payloads), 31)
            self.assertEqual(
                [payload["postId"] for payload in receiver_session.mention_payloads],
                ["notification-run-1"] * 16 + ["notification-run-2"] * 15,
            )
            self.assertEqual(receiver_session.mention_payloads[0]["mentions"], [{
                "actorPtid": sender.ptid, "offset": 0, "length": 6, "display": "Alice",
            }])
            for phase in ("publication", "comment", "duplicate"):
                with self.subTest(phase=phase):
                    sender_session.publication_state = "PUBLISH_FAILED" if phase == "publication" else "PUBLISHED"
                    receiver_session.comment_state = "COMMENT_FAILED" if phase == "comment" else "COMMENT_POSTED"
                    receiver_session.duplicate_comments = phase == "duplicate"
                    with self.assertRaises(GateError):
                        gate._run_moments_journey(
                            sender_session=sender_session, receiver_session=receiver_session,
                            sender=sender, receiver=receiver, journey=journey, journey_id="run",
                        )

        self.assertEqual(result["post"]["postId"], "post-1")
        self.assertTrue(result["reactionCommitted"])
        self.assertTrue(result["reactionRolledBack"])
        self.assertTrue(result["draftRestartReadback"])


class RecoveryArchiveSearchExecutionTests(unittest.TestCase):
    def _session_and_gate(self, responses, expected_id="edited-message"):
        session, gate = Mock(), SimulatorSocialGate("recovery")
        message_ids = [] if expected_id is None else [expected_id]
        observed = {"query": "unique-token", "messageIds": message_ids, "coverage": ["1"]}
        reads = iter(responses)

        def call(action, payload):
            if action == "messaging.search":
                self.assertEqual(payload, {
                    "conversationId": "conversation", "query": "unique-token", "limit": 100,
                })
                value = next(reads)
                if isinstance(value, BaseException):
                    raise value
                return value
            self.assertEqual((action, payload), (
                "navigation.apply", {"kind": "primary", "routeId": "tab:chat"},
            ))

        session.call_action.side_effect = call
        session.execute_script.side_effect = [True, observed]
        gate._click_ui = Mock()
        return session, gate, observed

    def test_archive_search_reacquires_only_the_source_changed_read(self):
        for message in (
            "Mobile Acceptance action 'messaging.search' failed: SEARCH_SOURCE_CHANGED",
            "Mobile Acceptance action 'messaging.search' transport failed: "
            "Appium POST /session/native/execute/async failed with SEARCH_SOURCE_CHANGED",
        ):
            with self.subTest(message=message):
                session, gate, observed = self._session_and_gate([
                    DriverError(message), [{"messageId": "edited-message"}],
                ])
                capture = Mock()
                with patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep") as sleep:
                    result = gate._archive_search(
                        session, "conversation", "unique-token", "edited-message", capture=capture,
                    )
                self.assertEqual(result, {"nativeMessageIds": ["edited-message"], "visible": observed})
                self.assertEqual(session.call_action.call_count, 3)
                sleep.assert_called_once_with(0.25)
                self.assertEqual(gate._click_ui.call_count, 4)
                capture.assert_called_once_with()

    def test_archive_search_rejects_wrong_body_after_source_changed_read(self):
        session, gate, _ = self._session_and_gate([
            DriverError("Mobile Acceptance action 'messaging.search' failed: SEARCH_SOURCE_CHANGED"),
            [{"messageId": "obsolete-original"}],
        ], expected_id=None)
        capture = Mock()
        with patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            with self.assertRaisesRegex(GateError, "current effective body"):
                gate._archive_search(session, "conversation", "unique-token", None, capture=capture)
        self.assertEqual(session.call_action.call_count, 2)
        gate._click_ui.assert_not_called()
        capture.assert_not_called()

    def test_archive_search_does_not_retry_other_errors_or_invalid_results(self):
        for response in (
            DriverError("Mobile Acceptance action 'messaging.search' failed: SEARCH_PROTOCOL"),
            DriverError("Mobile Acceptance action 'messaging.search' transport failed: "
                        "Appium POST /session/native/execute/async failed with HTTP 500: SEARCH_SOURCE_CHANGED"),
            DriverError("Mobile Acceptance action 'messaging.search' failed: SEARCH_SOURCE_CHANGED extra"),
            None, {}, [None],
        ):
            with self.subTest(response=response):
                session, gate, _ = self._session_and_gate([response])
                capture = Mock()
                with patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep") as sleep:
                    with self.assertRaises(DriverError if isinstance(response, DriverError) else GateError):
                        gate._archive_search(
                            session, "conversation", "unique-token", "edited-message", capture=capture,
                        )
                self.assertEqual(session.call_action.call_count, 1)
                sleep.assert_not_called()
                gate._click_ui.assert_not_called()
                capture.assert_not_called()

    def test_archive_search_source_change_exhausts_the_original_wait_budget(self):
        session, gate, _ = self._session_and_gate([
            DriverError("Mobile Acceptance action 'messaging.search' failed: SEARCH_SOURCE_CHANGED"),
        ])
        capture = Mock()
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
            side_effect=[0, 0, 30],
        ), patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep") as sleep:
            with self.assertRaisesRegex(GateError, "stable source revision did not converge"):
                gate._archive_search(
                    session, "conversation", "unique-token", "edited-message", capture=capture,
                )
        self.assertEqual(session.call_action.call_count, 1)
        sleep.assert_called_once_with(0.25)
        gate._click_ui.assert_not_called()
        capture.assert_not_called()

    def test_archive_search_uses_the_visible_messages_menu_and_preserves_its_oracle(self):
        for expected_id in ("edited-message", None):
            with self.subTest(expected_id=expected_id):
                events = []
                session, gate = Mock(), SimulatorSocialGate("recovery")
                message_ids = [expected_id] if expected_id is not None else []
                observed = {"query": "unique-token", "messageIds": message_ids, "coverage": ["1"]}

                def call(action, payload):
                    if action == "messaging.search":
                        self.assertEqual(payload, {
                            "conversationId": "conversation", "query": "unique-token", "limit": 100,
                        })
                        return [{"messageId": value} for value in message_ids]
                    self.assertEqual((action, payload), (
                        "navigation.apply", {"kind": "primary", "routeId": "tab:chat"},
                    ))
                    events.append("messages")

                def click(_session, selector, _label):
                    expected = [
                        '[data-action-id="messages.new"]',
                        '[data-action-id="messages.global-search"]',
                        '[data-search-filter="messages"]',
                        '[data-action-id="mobile-search-submit"]',
                    ]
                    # The retained chat detail has no global SearchEntry. The
                    # Messages header exposes global search only inside its menu.
                    self.assertEqual(selector, expected[len(events) - 1])
                    events.append(selector)

                def execute(script, *args):
                    if "HTMLInputElement.prototype" in script:
                        self.assertEqual(args, ("unique-token",))
                        return True
                    self.assertEqual(args, ("unique-token", expected_id))
                    return observed

                session.call_action.side_effect = call
                session.execute_script.side_effect = execute
                gate._click_ui = Mock(side_effect=click)
                gate._wait_for_value = Mock(side_effect=lambda read, _label: read())
                capture = Mock()
                result = gate._archive_search(
                    session, "conversation", "unique-token", expected_id, capture=capture,
                )
                self.assertEqual(result, {"nativeMessageIds": message_ids, "visible": observed})
                self.assertEqual(len(events), 5)
                capture.assert_called_once_with()

    def test_archive_search_rejects_wrong_effective_body_before_opening_ui(self):
        session, gate = Mock(), SimulatorSocialGate("recovery")
        session.call_action.return_value = [{"messageId": "obsolete-original"}]
        gate._click_ui = Mock()
        capture = Mock()
        with self.assertRaisesRegex(GateError, "current effective body"):
            gate._archive_search(session, "conversation", "unique-token", None, capture=capture)
        self.assertEqual(session.call_action.call_count, 1)
        gate._click_ui.assert_not_called()
        capture.assert_not_called()


class RecoveryArchiveTailExecutionTests(unittest.TestCase):
    def exercise(self, *, fail: str | None = None):
        from tooling.acceptance.gates.mobile.recovery_parent_report_test import archive_tail_fixture

        fixture = archive_tail_fixture()
        journey_id = "testarchive"
        texts = {
            "root": f"archiveroot{journey_id}", "quote": f"archivequote{journey_id}",
            "thread": f"archivethread{journey_id}", "edited": f"archiveoriginal{journey_id}",
            "control": f"archivecontrol{journey_id}",
        }
        digest = lambda value: hashlib.sha256(value.encode()).hexdigest()
        for identity, value in fixture["knownMessages"].items():
            value["originalPlaintextSha256"] = digest(texts[identity])
            value["editedTextSha256"] = digest(f"archiveedited{journey_id}") if identity == "edited" else None
        for key in ("source", "afterBackup", "restored", "redaction"):
            for row in fixture[key]["rows"]["messages"]:
                if key != "redaction" or row["messageId"] != "edited":
                    row.update(fixture["knownMessages"][row["messageId"]])
        fixture["visibleHistory"].update(
            editedTextSha256=digest(f"archiveedited{journey_id}"), quotePreview=texts["root"],
        )
        for key, query in (
            ("edited", f"archiveedited{journey_id}"), ("original", texts["edited"]),
            ("redactedEdited", f"archiveedited{journey_id}"),
            ("redactedOriginal", texts["edited"]), ("control", texts["control"]),
        ):
            fixture["search"][key]["visible"]["query"] = query
        if fail == "source-drift":
            fixture["afterBackup"]["rows"]["authorityHead"]["eventHash"] = "07" * 32
        elif fail == "lost-edit":
            fixture["restored"]["rows"]["messages"][3].update(editedTextSha256=None, editedAtUnixMs=None)
        elif fail == "read-null":
            fixture["restored"] = None
        elif fail == "redaction-body":
            fixture["redaction"]["rows"]["messages"][3]["originalPlaintextSha256"] = digest(texts["edited"])
        events = []
        parent, sender_session, receiver_session, target = Mock(), Mock(), Mock(), Mock()
        sender_session.client_id = "sim-ios"
        receiver_session.client_id = "sim-ios-peer"
        receiver_session.session_id = "bob-appium"
        receiver_session.device.identifier = "bob-simulator"
        target.client_id = "sim-ios-recovery"
        parent.recovery_archive_spec.return_value = SimpleNamespace(client_id=target.client_id)
        parent.recovery_native_operation.side_effect = lambda op, payload: events.append(op)
        def probe(session):
            self.assertIs(session, sender_session)
            events.append("native-cancel-probe")
            if fail == "native-input-probe":
                raise GateError("Original native input probe failed")
            value = copy.deepcopy(fixture["nativeInputProbe"])
            if fail == "native-input-output":
                value["applicationOutput"]["rawStreamsInspected"] = False
            return value

        parent.probe_native_recovery_input.side_effect = probe
        reads = iter((fixture["source"], fixture["afterBackup"]))

        def source_action(action, payload=None):
            events.append(f"source:{action}")
            if action == "recovery.archive.observation":
                return next(reads)
            if action == "recovery.backup.completion":
                return fixture["backupCompletion"]
            if action == "recovery.backup.inventory":
                return fixture["inventory"]
            return None

        def target_action(action, payload=None):
            events.append(f"target:{action}:{(payload or {}).get('action', '')}")
            if action == "station.add":
                return {"verifiedStationPeerId": "station"}
            if action == "access.submit":
                if payload["kind"] == "start":
                    return {"decision": {"state": "LOGIN_REQUIRED", "attemptId": "attempt"}}
                return {"session": fixture["destinationAuthentication"]}
            if action == "lifecycle.scope.read":
                return {"activeStationPeerId": "station", "activeActorPtid": "alice", "deviceId": "fresh-device"}
            if action == "station.route.snapshot":
                return {
                    "activeStationPeerId": "station",
                    "entries": [{"stationPeerId": "station", "url": "https://station.example.test"}],
                    "binding": {
                        "stationPeerId": "station", "transportOrigin": "http://127.0.0.1:49152",
                    },
                }
            if action == "recovery.archive.observation":
                if payload["action"] == "scope":
                    return {
                        "capturePhase": "pending_engine_before_restore",
                        "profileId": "profile", "stationPeerId": "station",
                        "stationOrigin": "http://127.0.0.1:49152", "actorPtid": "alice",
                        "deviceId": "fresh-device", "deviceEnrolled": False,
                        "activationGeneration": 1,
                    }
                return (fixture["restored"] if payload["action"] == "read" else
                        fixture["redaction"] if payload["action"] == "source" else None)
            return None

        sender_session.call_action.side_effect = source_action
        target.call_action.side_effect = target_action
        target.execute_script.return_value = fixture["redactionUi"]
        receiver_session.call_action.return_value = fixture["receiverScopeBefore"]["scope"]
        sender = MessagingActor("sim-ios", "alice", "https://station.example.test", "station",
                                "alice", "station-account:alice", "@alice@station.example.test", "federation")
        receiver = dataclasses.replace(sender, client_id="sim-ios-peer", role="bob", ptid="bob")
        journey = Mock()
        sends = iter(fixture["messageIds"].values())

        def write(session, client, action, payload, label):
            events.append(f"write:{action}")
            identity = (next(sends) if action == "messaging.send" and not payload["plaintext"].startswith("archivecontinuation")
                        else payload.get("messageId", "continuation-message"))
            return {"state": "pending", "messageId": identity, "commandId": "command"}

        def consumed(session, conversation, identity, predicate, label):
            events.append("consume")
            text = (f"archiveedited{journey_id}" if identity == "edited" and "edit" in label.lower()
                    else texts.get(identity, f"archivecontinuation{'forward' if session is receiver_session else 'reverse'}{journey_id}"))
            # The actual predicate distinguishes original body, edit and retraction.
            row = {"plaintext": text, "editedText": f"archiveedited{journey_id}", "eventSequence": 20,
                   "retracted": True, "senderPtid": "bob" if identity == "continuation-message" and session is target else "alice"}
            if not predicate(row):
                raise GateError("Synthetic receiver did not meet the original predicate")
            return row, 0

        journey.call_write_action.side_effect = write
        journey.wait_for_message.side_effect = consumed
        journey.wait_for_authenticated_runtime.side_effect = lambda *args: events.append("wait-active")
        gate = SimulatorSocialGate("recovery", parent_runtime=parent)
        gate._click_ui = Mock(side_effect=lambda *args: events.append("visible-click"))
        gate._start_social_session = Mock(side_effect=lambda *args: (events.append("target-start"), target)[1])
        gate._verify_build_identity = Mock(return_value=fixture["destinationBuildIdentity"])
        gate._restart_ios_application = Mock(side_effect=lambda *args, **kwargs: events.append("target-restart"))
        gate._open_chat_conversation = Mock()
        viewport_sessions = {}
        for session in (receiver_session, target):
            overrides = {"rowId": "continuation-message"}
            if session is target:
                if fail == "continuation-foreign-window":
                    overrides["surface"] = "messages:friend:another-conversation:"
                elif fail == "continuation-absent-viewport":
                    overrides["viewportCount"] = 0
            viewport_sessions[session.client_id] = (
                SimulatorSocialGateTests()._received_media_session(**overrides)
            )

        def reveal(session, conversation, *, message_id):
            events.append(f"reveal:{session.client_id}")
            viewport_session, _ = viewport_sessions[session.client_id]
            self.assertEqual(message_id, "continuation-message")
            return SimulatorSocialGate._reveal_chat_message(
                gate, viewport_session, conversation, message_id=message_id,
            )

        gate._reveal_chat_message = Mock(side_effect=reveal)

        def read_visible(session, script, *args):
            if ".some(n =>" not in script:
                return fixture["redactionUi"]
            events.append(f"visible-continuation:{session.client_id}")
            _, state = viewport_sessions[session.client_id]
            self.assertTrue(state["mounted"] and state["inViewport"])
            if session is target and fail == "continuation-plaintext-mismatch":
                return None
            return True

        for session in (receiver_session, target):
            session.execute_script.side_effect = (
                lambda script, *args, session=session: read_visible(session, script, *args)
            )

        def visible_history(*args, capture):
            events.append("visible-history")
            for stage in ("history-edit-quote", "history-quote-target", "history-thread"):
                capture(stage)
            return fixture["visibleHistory"]

        gate._archive_visible_history = Mock(side_effect=visible_history)
        searches = iter(fixture["search"].values())
        def search(*args, capture):
            capture()
            return next(searches)

        gate._archive_search = Mock(side_effect=search)
        def capture_client(artifacts, session, capture_id):
            stage = capture_id.rsplit("/", 1)[-1]
            events.append(f"capture:{stage}:{session.client_id}")
            return fixture["captures"][stage]

        gate._capture_client = Mock(side_effect=capture_client)
        def wait_for_value(check, label):
            for _ in range(3):
                value = check()
                if value:
                    return value
            raise GateError(f"{label} did not converge")

        gate._wait_for_value = wait_for_value
        def retire(**kwargs):
            self.assertEqual(kwargs["device_id"], "fresh-device")
            self.assertEqual(kwargs["preserved_device_ids"], {"source-device", "bob-device"})
            events.append("retire-destination")
            if fail == "retire":
                raise OSError("device retirement failed")
            return {"status": "revoked", "otherDeviceStatusesPreserved": True}
        try:
            with patch(
                "tooling.acceptance.gates.mobile.simulator_social_e2e.retire_preset_actor_device",
                side_effect=retire,
            ):
                result = gate._run_recovery_archive_tail(
                    artifacts=Mock(), sender_session=sender_session, receiver_session=receiver_session,
                    sender=sender, receiver=receiver, journey=journey, journey_id=journey_id,
                    conversation_id="conversation", source_spec=Mock(),
                    resources={"archivePreparation": fixture["destinationPreparation"]},
                    server_url="http://127.0.0.1:4723", expected_build_identity={},
                )
            self.assertEqual(gate.cleanup[-1]["status"], "failed" if fail == "retire" else "passed")
            return result, events
        except GateError:
            if fail is None:
                raise
            return None, events

    def test_actual_tail_consumes_saved_archive_before_active_wait_and_keeps_bob(self):
        from tooling.acceptance.gates.mobile.recovery_parent_report import require_archive_tail

        result, events = self.exercise()
        self.assertIsNotNone(result)
        require_archive_tail(result)
        self.assertLess(events.index("target:recovery.archive.observation:scope"),
                        events.index("target:recovery.archive.observation:arm"))
        self.assertLess(events.index("target:station.route.snapshot:"),
                        events.index("target:recovery.archive.observation:arm"))
        self.assertEqual(events.count("target:recovery.archive.observation:arm"), 1)
        self.assertEqual(events.count("target:recovery.archive.observation:read"), 1)
        self.assertLess(events.index("target:recovery.archive.observation:arm"),
                        events.index("native_recovery_begin_restore"))
        self.assertLess(events.index("target:recovery.archive.observation:read"), events.index("wait-active"))
        self.assertLess(events.index("wait-active"), events.index("visible-history"))
        self.assertNotIn("target:runtime.prepareActorIdentity:", events)
        self.assertEqual(len(result["captures"]), 12)
        self.assertLess(events.index("visible-history"), events.index("capture:history-edit-quote:sim-ios-recovery"))
        self.assertLess(events.index("capture:continuation-reverse:sim-ios-recovery"),
                        events.index("native_recovery_clear"))
        self.assertEqual(events[-1], "retire-destination")

    def test_disposable_enrollment_retires_after_all_receipts_and_on_failed_restore(self):
        for failure in (None, "lost-edit", "read-null", "redaction-body"):
            with self.subTest(failure=failure):
                _, events = self.exercise(fail=failure)
                self.assertEqual(events.count("retire-destination"), 1)
                self.assertLess(events.index("native_recovery_clear"), events.index("retire-destination"))

    def test_disposable_retirement_error_records_failed_cleanup(self):
        result, events = self.exercise(fail="retire")
        self.assertIsNotNone(result)
        self.assertEqual(events[-1], "retire-destination")

    def test_original_tail_qualifies_native_cancel_before_backup(self):
        result, events = self.exercise()
        self.assertEqual(events.count("native-cancel-probe"), 1)
        self.assertLess(events.index("native-cancel-probe"), events.index("native_recovery_begin_backup"))
        self.assertTrue(result["nativeInputProbe"]["applicationOutput"]["rawStreamsInspected"])

    def test_continuation_positions_both_exact_messages_before_plaintext_and_capture(self):
        result, events = self.exercise()
        self.assertIsNotNone(result)
        for direction, client in (
            ("forward", "sim-ios-peer"), ("reverse", "sim-ios-recovery"),
        ):
            self.assertLess(events.index(f"reveal:{client}"),
                            events.index(f"visible-continuation:{client}"))
            self.assertLess(events.index(f"visible-continuation:{client}"),
                            events.index(f"capture:continuation-{direction}:{client}"))

    def test_continuation_rejects_foreign_absent_or_undecrypted_receiver_before_capture(self):
        for failure in (
            "continuation-foreign-window", "continuation-absent-viewport",
            "continuation-plaintext-mismatch",
        ):
            with self.subTest(failure=failure):
                result, events = self.exercise(fail=failure)
                self.assertIsNone(result)
                self.assertIn("reveal:sim-ios-recovery", events)
                self.assertNotIn("capture:continuation-reverse:sim-ios-recovery", events)
                self.assertEqual(events[-1], "retire-destination")

    def test_original_tail_refuses_failed_native_probe_before_backup(self):
        for failure in ("native-input-probe", "native-input-output"):
            with self.subTest(failure=failure):
                result, events = self.exercise(fail=failure)
                self.assertIsNone(result)
                self.assertIn("native-cancel-probe", events)
                self.assertNotIn("native_recovery_begin_backup", events)
                self.assertNotIn("target-start", events)

    def test_original_tail_refuses_drift_lost_edit_null_capture_and_plaintext_redaction(self):
        for failure in ("source-drift", "lost-edit", "read-null", "redaction-body"):
            with self.subTest(failure=failure):
                result, events = self.exercise(fail=failure)
                self.assertIsNone(result)
                self.assertIn("native_recovery_clear", events)
                if failure == "source-drift":
                    self.assertNotIn("target-start", events)
                if failure in {"lost-edit", "read-null"}:
                    self.assertNotIn("wait-active", events)
                    self.assertIn("target:recovery.archive.observation:cancel", events)

class RecoveryArchivePendingEngineTests(unittest.TestCase):
    def read(self, snapshots, *, scope=None, route=None, timeout=False):
        gate = object.__new__(SimulatorSocialGate)
        session = Mock()
        values = iter(snapshots)
        def call(action, payload=None):
            if action == "lifecycle.scope.read":
                return scope if scope is not None else {
                    "activeStationPeerId": "station", "activeActorPtid": "alice", "deviceId": "fresh",
                }
            if action == "station.route.snapshot":
                if isinstance(route, Exception):
                    raise route
                return self.route_snapshot() if route is None else route
            return next(values)

        session.call_action.side_effect = call
        with patch(
            "tooling.acceptance.gates.mobile.simulator_social_e2e.time.monotonic",
            side_effect=[0, 0, 31] if timeout else [0, 0, 1, 2, 31],
        ), patch("tooling.acceptance.gates.mobile.simulator_social_e2e.time.sleep"):
            result = gate._wait_for_archive_pending_engine(
                session, profile_id="profile", station_peer_id="station",
                station_origin="https://station.test", actor_ptid="alice",
            )
        return result, session

    def snapshot(self, **changes):
        return {
            "capturePhase": "pending_engine_before_restore",
            "profileId": "profile", "stationPeerId": "station",
            "stationOrigin": "http://127.0.0.1:49152", "actorPtid": "alice",
            "deviceId": "fresh", "deviceEnrolled": False,
            "activationGeneration": 1, **changes,
        }

    def route_snapshot(self):
        return {
            "activeStationPeerId": "station",
            "entries": [{"stationPeerId": "station", "url": "https://station.test"}],
            "binding": {"stationPeerId": "station", "transportOrigin": "http://127.0.0.1:49152"},
        }

    def test_waits_for_actual_native_engine_without_waiting_for_frontend_active(self):
        result, session = self.read([
            None, self.snapshot(),
        ], scope={
            "activeStationPeerId": "station", "activeActorPtid": "alice",
            "deviceId": "fresh", "phase": "BOOTSTRAPPING",
        })
        self.assertEqual(result["phase"], "BOOTSTRAPPING")
        self.assertEqual([call.args[0] for call in session.call_action.call_args_list], [
            "lifecycle.scope.read", "recovery.archive.observation",
            "lifecycle.scope.read", "recovery.archive.observation",
            "station.route.snapshot",
        ])
        self.assertEqual(
            [call.args[1] for call in session.call_action.call_args_list if len(call.args) == 2],
            [{"action": "scope"}, {"action": "scope"}],
        )

    def test_uses_the_route_owners_transport_origin_while_checking_public_station_identity(self):
        result, session = self.read([self.snapshot()])
        self.assertEqual(result["deviceId"], "fresh")
        self.assertEqual(
            [call.args[0] for call in session.call_action.call_args_list],
            ["lifecycle.scope.read", "recovery.archive.observation", "station.route.snapshot"],
        )
        with self.assertRaises(GateError):
            self.read([self.snapshot(stationOrigin="https://station.test")])

    def test_missing_or_foreign_route_cannot_qualify_the_native_engine(self):
        valid = self.route_snapshot()
        invalid = [
            {},
            {**valid, "binding": None},
            {**valid, "activeStationPeerId": "other"},
            {**valid, "binding": {**valid["binding"], "stationPeerId": "other"}},
            {**valid, "binding": {"stationPeerId": "station"}},
            {**valid, "binding": {**valid["binding"], "transportOrigin": "http://127.0.0.1:49153"}},
            {**valid, "entries": []},
            {**valid, "entries": valid["entries"] * 2},
            {**valid, "entries": [{"stationPeerId": "station", "url": "https://other.test"}]},
        ]
        for route in invalid:
            with self.subTest(route=route), self.assertRaises(GateError):
                self.read([self.snapshot()], route=route)

    def test_route_read_failure_is_not_retried_or_treated_as_absence(self):
        with self.assertRaisesRegex(DriverError, "route read failed"):
            self.read([self.snapshot()], route=DriverError("route read failed"))

    def test_native_engine_absence_exhausts_original_deadline(self):
        with self.assertRaisesRegex(GateError, "did not converge"):
            self.read([None], timeout=True)

    def test_foreign_native_scope_and_non_pending_status_fail_immediately(self):
        for key, value in (
            ("profileId", "foreign"), ("stationPeerId", "foreign"),
            ("stationOrigin", "https://foreign.test"), ("actorPtid", "bob"),
            ("deviceId", "old"), ("capturePhase", "after_restore_commit_before_activate"),
            ("deviceEnrolled", True), ("deviceEnrolled", None),
            ("activationGeneration", 0), ("activationGeneration", True),
        ):
            with self.subTest(key=key, value=value), self.assertRaises(GateError):
                self.read([self.snapshot(**{key: value})])

    def test_invalid_or_failed_native_read_is_not_retried(self):
        for snapshot in (
            {}, {"messaging": None}, {"messaging": {"status": "empty", "data": None}},
            {"messaging": {"status": "error", "error": "native read failed", "data": None}},
            {"messaging": {"status": "ok", "error": None, "data": None}},
        ):
            with self.subTest(snapshot=snapshot), self.assertRaises(GateError):
                self.read([snapshot])

    def test_foreign_authenticated_scope_fails_before_native_read(self):
        with self.assertRaisesRegex(GateError, "another account"):
            self.read([], scope={
                "activeStationPeerId": "station", "activeActorPtid": "bob", "deviceId": "fresh",
            })


if __name__ == "__main__":
    unittest.main()
