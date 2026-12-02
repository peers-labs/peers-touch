"""Fixture pacing checks; these do not prove native message delivery."""
from __future__ import annotations

import unittest
import hashlib
import json
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.chat import device_search_runner as runner


class DeviceSearchSeedTests(unittest.TestCase):
    def fixture(self, *, stalled=False, incomplete=False):
        gate = object.__new__(runner.DeviceSearchGate)
        gate.clients = {"alice": object(), "bob": object()}
        gate.conversation = "conversation"
        gate.query = "周会 fixture"
        gate.token = "fixture"
        gate.ptids = {"alice": "actor-alice", "bob": "actor-bob"}
        gate.device_ids = {"alice": "device-alice", "bob": "device-bob"}
        gate.manifest = {"runId": "suite", "source": {"commit": "source"},
                         "actorManifest": {"path": "actors.json"}}
        gate.report = SimpleNamespace(runtime={"search": {"resources": {}}}, evidence={})
        committed: list[str] = []
        outstanding: list[str] = []
        batches: list[tuple[int, int]] = []
        sends = 0
        pending_reads = 0

        def harness(client, method, payload, **kwargs):
            nonlocal sends, pending_reads
            role = "alice" if client is gate.receiver else "bob"
            if method == "identityState":
                return {"authenticated": True, "actorPtid": gate.ptids[role]}
            if method == "deviceSearchPresentation":
                return {"identity": json.dumps([1, gate.ptids[role]])}
            if method == "sendInteractionMessage":
                sends += 1
                message_id = f"root-{sends}"
                if payload.get("threadRootMessageId"):
                    # A committed thread reply never enters the main page.
                    return {"messageId": message_id}
                outstanding.append(message_id)
                return {"messageId": message_id}
            if method == "sendInteractionMessageBatch":
                self.assertIs(client, gate.clients["bob"])
                self.assertEqual(outstanding, [], "next batch preceded receiver commit")
                start, count = payload["startIndex"], payload["count"]
                self.assertLessEqual(count, gate.history_batch_size)
                batches.append((start, count))
                ids = [f"filler-{i}" for i in range(start, start + count)]
                outstanding.extend(ids)
                pending_reads = 0
                return {"messageIds": ids[:-1] if incomplete else ids}
            self.assertEqual(method, "messagePage")
            self.assertIs(client, gate.receiver)
            self.assertEqual(payload["limit"], 100)
            pending_reads += 1
            # Admission stays invisible until the second receiver observation.
            if pending_reads >= 2 and not (stalled and batches):
                committed.extend(outstanding)
                outstanding.clear()
            return {"messageIds": list(committed)}

        def wait(predicate, description, timeout):
            self.assertEqual(timeout, 30)
            for _ in range(3):
                if predicate():
                    return True
            raise GateError("timed out waiting for receiver commits seeded message")

        return gate, harness, wait, batches

    def run_seed(self, gate, harness, wait):
        from tooling.acceptance.gates.chat import device_search_fixture as fixture
        inputs = []

        def persist(owner, name, payload):
            if name == "input":
                inputs.append(payload)
                self.assertEqual(gate.message if hasattr(gate, "message") else "", "")
                self.assertEqual(len(payload["samples"]), gate.history_count + 2)
            return {"path": name, "sha256": hashlib.sha256(
                json.dumps(payload, ensure_ascii=False).encode()).hexdigest()}

        with patch.object(runner, "async_harness", side_effect=harness), \
                patch.object(runner, "wait_until", side_effect=wait), \
                patch.object(fixture, "async_harness", side_effect=harness), \
                patch.object(fixture, "persist_fixture_artifact", side_effect=persist), \
                patch.dict(fixture.os.environ, {
                    fixture.RUN_WORKSPACE_ENV: "workspace", fixture.RUN_GATE_ENV: gate.gate_id,
                    fixture.RUN_ID_ENV: "run",
                }):
            gate.seed()
        self.assertEqual(len(inputs), 1)

    def test_all_history_is_received_before_each_next_admission(self):
        gate, harness, wait, batches = self.fixture()
        self.run_seed(gate, harness, wait)
        self.assertEqual(batches, [(1, 10), (11, 10), (21, 10),
                                   (31, 10), (41, 10), (51, 5)])
        resources = gate.report.runtime["search"]["resources"]
        expected = {f"filler-{i}" for i in range(1, 56)}
        self.assertEqual(set(resources["fillerIds"]), expected)
        self.assertEqual(set(resources["receiverFillerIds"]), expected)

    def test_stalled_receiver_stops_without_more_admission_or_replay(self):
        gate, harness, wait, batches = self.fixture(stalled=True)
        with self.assertRaisesRegex(GateError, "receiver commits seeded message"):
            self.run_seed(gate, harness, wait)
        self.assertEqual(batches, [(1, 10)])
        self.assertNotIn("receiverFillerIds", gate.report.runtime["search"]["resources"])

    def test_incomplete_admission_fails_before_another_batch(self):
        gate, harness, wait, batches = self.fixture(incomplete=True)
        with self.assertRaisesRegex(GateError, "did not admit every required message"):
            self.run_seed(gate, harness, wait)
        self.assertEqual(batches, [(1, 10)])

    def test_next_page_cannot_click_a_visible_but_disabled_action(self):
        gate = object.__new__(runner.DeviceSearchGate)
        gate.clients = {"alice": Mock()}
        gate.report = SimpleNamespace(runtime={"search": {}})
        gate.settled = Mock()
        gate.wait_js = Mock(side_effect=GateError("next page remains disabled"))
        with self.assertRaisesRegex(GateError, "remains disabled"):
            gate.next_search_page(40, 55, 90)
        gate.receiver.find_element.assert_not_called()
        self.assertNotIn("paginationActions", gate.report.runtime["search"])

    def test_next_page_keeps_original_counts_and_one_action_after_admission(self):
        gate = object.__new__(runner.DeviceSearchGate)
        gate.clients = {"alice": Mock()}
        gate.report = SimpleNamespace(runtime={"search": {}})
        gate.settled = Mock()
        gate.surface = Mock(side_effect=[{"resultCount": 40}, {"resultCount": 55}])
        events = []
        gate.replay = SimpleNamespace(
            begin_action=Mock(side_effect=lambda name, intent: (
                events.append("before-observation"), {"name": name, "intent": intent},
            )[1]),
            finish_action=Mock(side_effect=lambda pending: events.append("after-observation")),
        )

        def wait(expression, description, timeout=30):
            if ".disabled" in expression:
                self.assertIn("length === 40", expression)
                events.append("enabled")
            else:
                self.assertIn("length === 55", expression)
                self.assertIn("aria-busy", expression)
                self.assertEqual(timeout, 90)
                events.append("completed")

        gate.wait_js = wait
        gate.receiver.find_element.return_value.click.side_effect = lambda: events.append("click")
        gate.next_search_page(40, 55, 90)
        self.assertEqual(events, ["enabled", "before-observation", "click", "completed", "after-observation"])
        gate.replay.begin_action.assert_called_once_with("pagination_40_55", {"kind": "more"})
        gate.replay.finish_action.assert_called_once()
        gate.receiver.find_element.return_value.click.assert_called_once()
        self.assertEqual(gate.report.runtime["search"]["paginationActions"][0]["afterCount"], 55)

    def test_geometry_observation_cannot_change_keyboard_focus_or_query(self):
        gate = object.__new__(runner.DeviceSearchGate)
        gate.clients = {"alice": Mock()}
        gate.report = SimpleNamespace(runtime={"search": {}})
        gate.assert_condition = Mock()
        gate.receiver.find_element.side_effect = AssertionError(
            "a geometry observation must not click or focus a control"
        )
        gate.receiver.execute_script.side_effect = AssertionError(
            "a geometry observation must use its already captured frame"
        )
        geometry = {
            "viewport": {"width": 960, "height": 640},
            **{region: {"x": 10, "y": 10, "width": 100, "height": 100}
               for region in runner.GEOMETRY_REGIONS},
        }
        gate.record_geometry("keyboard_row_focus", {
            "searchOpen": True, "geometry": geometry,
        })
        gate.assert_condition.assert_called_once_with(
            "search_geometry_stability", True,
            "painted Search geometry across 1 observations",
        )
        self.assertEqual(gate.report.runtime["search"]["geometry"], [{
            "name": "keyboard_row_focus", **geometry,
        }])
        gate.receiver.find_element.assert_not_called()
        gate.receiver.execute_script.assert_not_called()


class SearchPresentationOracleTests(unittest.TestCase):
    def geometry(self):
        return {
            "viewport": {"width": 960, "height": 640},
            **{region: {"x": 10, "y": 10, "width": 100, "height": 100}
               for region in runner.GEOMETRY_REGIONS},
            "footer": None, "actions": None,
        }

    def row(self, width=500):
        return {
            "kind": "message", "height": 44, "contentWidth": width,
            "metadataWidth": min(190, max(100, width * .3)), "metadataHeight": 32,
            "metadataLines": [
                {"text": "发送者", "title": "发送者"},
                {"text": "11月30日 16:00", "title": "11月30日 16:00"},
            ],
            "title": "周会完整消息", "accessibleText": "周会完整消息发送者11月30日 16:00",
            "titleWhiteSpace": "nowrap",
            "titleMask": "linear-gradient(to right, black 88%, transparent)",
            "messageIcon": False, "zone": False,
        }

    def test_scrolling_coverage_does_not_resize_the_persistent_shell(self):
        initial, scrolled = self.geometry(), self.geometry()
        scrolled["coverage"] = {"x": 10, "y": -100, "width": 100, "height": 50}
        self.assertTrue(runner.stable_search_geometry([initial, scrolled]))
        scrolled["body"] = {**scrolled["body"], "height": 90}
        self.assertFalse(runner.stable_search_geometry([initial, scrolled]))

    def test_reintroduced_bottom_toolbar_is_rejected(self):
        sample = self.geometry()
        for key in ("footer", "actions"):
            with self.subTest(key=key):
                self.assertFalse(runner.stable_search_geometry([
                    {**sample, key: {"x": 10, "y": 10, "width": 100, "height": 20}},
                ]))

    def test_tracks_follow_actual_container_and_both_bounds(self):
        for width in (250, 500, 700):
            with self.subTest(width=width):
                row = self.row(width)
                self.assertTrue(runner.compact_search_rows([row]))
                row["metadataWidth"] += 5
                self.assertFalse(runner.compact_search_rows([row]))

    def test_duplicate_owner_line_icons_and_missing_time_are_rejected(self):
        for change in (
            {"metadataLines": self.row()["metadataLines"] + [{"text": "联系人", "title": "联系人"}]},
            {"metadataLines": self.row()["metadataLines"][:1]},
            {"messageIcon": True}, {"zone": True}, {"height": 60},
            {"metadataHeight": 48}, {"titleMask": "none"}, {"accessibleText": "周会…"},
        ):
            with self.subTest(change=change):
                self.assertFalse(runner.compact_search_rows([{**self.row(), **change}]))

    def test_missing_or_nonfinite_observations_do_not_pass(self):
        for rows in (None, [], [{}], [{**self.row(), "metadataWidth": float("nan")}]):
            with self.subTest(rows=rows):
                self.assertFalse(runner.compact_search_rows(rows))


if __name__ == "__main__":
    unittest.main()
