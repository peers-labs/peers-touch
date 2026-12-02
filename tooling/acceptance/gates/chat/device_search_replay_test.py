"""Original-operation counterexamples. Synthetic checks are not Native proof."""
import copy
import json
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.core import GateError
from tooling.acceptance.gates.chat import device_search_replay as replay
from tooling.acceptance.gates.chat.device_search_e2e import UI_ASSERTIONS, validate_ui_inventory
from tooling.acceptance.core import ArtifactRef
from tooling.acceptance.gates.chat.native_two_client_e2e import GateError as NativeGateError


def search_owner():
    identity = json.dumps([2, "alice"], separators=(",", ":"))
    reads, rows, items, hashes = [], [], [], []
    for index, private in enumerate((False, True)):
        resource = {"kind": "social-post", "id": f"post-{index}", "authorityNamespace": "social",
                    "contentRevision": "revision", "anchor": {"kind": "post", "id": f"post-{index}"}}
        source = {"sourceId": f"source-{index}", "bindingId": "original-binding",
                  "sourceRevision": "original-revision", "policyRevision": "original-policy",
                  "readScope": "original-scope", "noStore": private}
        read = {"requestId": f"original-read-{index}", "identity": identity, "partition": "original",
                "sources": [source, {"sourceId": "unused", "policyRevision": "also-retained"}],
                "query": "query", "filter": "social", "mode": "submit", "cursor": f"cursor-{index}",
                "locale": "en", "refresh": False}
        row = {"rowKey": f"row-{index}", "requestId": read["requestId"], "sourceId": source["sourceId"],
               "resource": resource, "stage": "final"}
        reads.append(read)
        rows.append(row)
        items.append({"resource": resource, "sourceId": source["sourceId"],
                      "title": f"title-{index}", "snippet": f"snippet-{index}"})
        hashes.append({"rowRead": row, "title": replay.text_digest(f"title-{index}"),
                       "snippet": replay.text_digest(f"snippet-{index}")})
    return {"open": True, "currentIntent": True, "status": "ready", "identity": identity,
            "query": "query", "filter": "social", "mode": "submit", "openRequestId": "previous-open",
            "page": {"items": items, "nextCursor": "original-next"},
            "readObservation": {"responseRead": reads[-1], "reads": reads, "rows": rows, "missingRows": []},
            "textDigests": {"accepted": True, "identity": identity, "rows": hashes}}


def original_open(owner, index=1):
    row = owner["readObservation"]["rows"][index]
    return {"accepted": True, "observation": {
        "requestId": "actual-open", "identity": owner["identity"], "generation": 8,
        "rowRead": row, "read": owner["readObservation"]["reads"][index],
        "resource": row["resource"], "sourceId": row["sourceId"],
        "phase": "original-target", "outcome": "opened",
        "resolved": {"resource": row["resource"], "resolverBinding": "social.device.open"},
    }}


def public_search_owner(comment=False):
    owner = search_owner()
    row = owner["readObservation"]["rows"][0]
    source = owner["readObservation"]["reads"][0]["sources"][0]
    source.update({"sourceId": "station.social.public", "bindingId": "social.station.public.read",
                   "noStore": True})
    row["sourceId"] = source["sourceId"]
    owner["page"]["items"][0]["sourceId"] = source["sourceId"]
    resource = row["resource"]
    resource["authorityNamespace"] = "social:public:station.example:18680"
    if comment:
        resource.update({"kind": "social-comment", "anchor": {"kind": "comment", "id": resource["id"]},
                         "parent": {"kind": "social-post", "id": "parent",
                                    "authorityNamespace": resource["authorityNamespace"]}})
    return owner


def original_frame(owner=None):
    owner = replay.qualified_search_owner(owner if owner is not None else search_owner())
    displayed = [{
        "rowKey": row["rowKey"], "sourceId": row["sourceId"],
        "id": row["resource"]["id"], "kind": row["resource"]["kind"],
    } for row in owner["readObservation"]["rows"]]
    # The owner's fused read order differs from its actual grouped DOM order.
    displayed.reverse()
    rows = [{
        "rowKey": row["rowKey"], "kind": "moment", "title": "private diagnostic text",
        "snippet": "private diagnostic snippet", "copyText": "private diagnostic copy",
        "copyable": True, "metaText": "original author\ntime",
        "resource": {key: row[key] for key in ("id", "sourceId", "kind")},
    } for row in displayed]
    return {
        "accepted": True, "owner": owner,
        "dom": {"query": "query", "displayedQuery": "query", "rows": displayed,
                "context": {"selectedRowKey": "row-1", "scrollTop": 19}},
        "presentation": {
            "model": {"query": "query", "displayedQuery": "query", "status": "ready",
                      "isProgressive": False, "functionsMode": False, "opening": False,
                      "filters": [{"id": "social", "active": True}],
                      "groups": [{"key": "social", "labelKey": "Social", "rows": rows}]},
            "labels": {"search.close": "Close"}, "theme": {"--pt-primary": "#123456"},
            "geometry": {"viewport": {"width": 1024, "height": 800}},
            "text": "private diagnostic text",
            "accessibleNames": [{"name": "private diagnostic text"}],
        },
    }


class OriginalReplayTests(unittest.TestCase):
    def ui_inventory_fixture(self):
        def ref(path, kind="application/json"):
            return {"artifactKind": "acceptance-artifact-ref", "workspaceId": "a" * 16,
                    "gateId": "chat-device-search-native-e2e",
                    "runId": "20261201T000000000000Z-" + "b" * 32,
                    "path": path, "sha256": "a" * 64, "mediaType": kind}
        source = ArtifactRef.from_dict(ref("reports/chat-device-search-native-e2e.json"))
        name = "recorded_before_action"
        image, dom = ref("evidence/capture.png", "image/png"), ref("evidence/capture.html", "text/html")
        frame_ref, journal_ref, input_ref = ref("evidence/frame.json"), ref("evidence/journal.json"), ref("evidence/input.json")
        frame = {"artifactKind": "search-original-frame", "inputRef": input_ref,
                 "screenshot": image, "dom": dom}
        journal = {"artifactKind": "search-original-journal", "fixture": {"inputRef": input_ref},
                   "frames": [{"name": name, "frameRef": frame_ref}], "entries": [], "gaps": []}
        artifacts = {frame_ref["path"]: frame, journal_ref["path"]: journal}
        store = SimpleNamespace(read_json=lambda reference: {
            "artifactKind": "search-replay-transport", "payload": artifacts[reference.path],
        })
        search = {"ui": {name: {"screenshot": image, "dom": dom},
                         **{required: {} for required in UI_ASSERTIONS}},
                  "originalReplay": {"kind": "original-operation-observations", "state": "recorded",
                                     "journalRef": journal_ref, "inputRef": input_ref,
                                     "frameCount": 1, "entryCount": 0, "gapCount": 0}}
        return search, source, store, journal, frame

    def test_final_inventory_keeps_every_original_obligation_and_qualifies_recorded_extras(self):
        search, source, store, _, _ = self.ui_inventory_fixture()
        self.assertIs(validate_ui_inventory(search, source, store), search["ui"])
        search["ui"].pop(next(iter(UI_ASSERTIONS)))
        with self.assertRaisesRegex(NativeGateError, "all Search UI obligations"):
            validate_ui_inventory(search, source, store)

    def test_final_inventory_refuses_unrecorded_or_rebound_capture(self):
        for change in ("unknown", "missing", "screenshot", "foreign-run", "gaps"):
            search, source, store, journal, frame = self.ui_inventory_fixture()
            if change == "unknown":
                search["ui"]["unrecorded"] = {}
            elif change == "missing":
                search["ui"].pop("recorded_before_action")
            elif change == "screenshot":
                frame["screenshot"] = {**frame["screenshot"], "path": "evidence/foreign.png"}
            elif change == "foreign-run":
                journal["frames"][0]["frameRef"]["runId"] = "20261201T000000000000Z-" + "c" * 32
            else:
                journal["gaps"].append({"reason": "missing-original-operation"})
            with self.subTest(change=change), self.assertRaises(NativeGateError):
                validate_ui_inventory(search, source, store)

    def test_legacy_inventory_still_requires_the_exact_original_set(self):
        search = {"ui": {name: {} for name in UI_ASSERTIONS}}
        self.assertIs(validate_ui_inventory(search, None, None), search["ui"])
        search["ui"]["unknown"] = {}
        with self.assertRaisesRegex(NativeGateError, "unrecorded"):
            validate_ui_inventory(search, None, None)

    def test_return_stores_the_full_existing_transaction_and_its_new_read_without_an_extra_capture(self):
        observed = original_frame()
        context = {
            "query": "query", "filter": "social", "selected": "post-1", "selectedRowKey": "row-1",
            "activeDescendant": "selected-row", "anchor": "post-1", "anchorRowKey": "row-1",
            "anchorTop": 30, "scrollTop": 19, "items": [{"rowKey": "row-1", "id": "post-1"}],
        }
        observed["dom"]["context"] = context
        for read in observed["owner"]["readObservation"]["reads"]:
            read["requestId"] = "returned-" + read["requestId"]
        for row in observed["owner"]["readObservation"]["rows"]:
            row["requestId"] = "returned-" + row["requestId"]
        gate = SimpleNamespace(common_fixture=SimpleNamespace(input_ref={"path": "input"}),
            report=SimpleNamespace(runtime={"search": {"ui": {
                "actual_return": {"rendering": {"searchOpen": True, "assertionPassed": True,
                    "originalObservation": observed}, "screenshot": "return.png", "dom": "return.html"},
            }}}), visible=Mock(), receiver=Mock())
        recorder = replay.DeviceSearchReplayRecorder(gate)
        saved = {}
        recorder.persist = Mock(side_effect=lambda name, payload: (
            saved.update({name: copy.deepcopy(payload)}) or {"path": name}
        ))
        entry = {"name": "opened", "query": "query", "filter": "social",
            "originalRequestId": "original-open", "originalOpenRef": {"path": "original-open"},
            "frameRef": {"path": "before-frame"}, "beforeObservationRef": {"path": "actual-before"},
            "returnContext": copy.deepcopy(context)}
        recorder.record_return(entry, "actual_return")
        self.assertEqual(len(recorder.frames), 1)
        frame = recorder.frames[0]
        self.assertEqual(entry["returnFrameRef"], frame["frameRef"])
        returned = saved[entry["returnRef"]["path"]]
        self.assertEqual(returned["returnOwnerObservationRef"], frame["ownerObservationRef"])
        self.assertEqual(returned["beforeObservationRef"], {"path": "actual-before"})
        self.assertEqual(saved[frame["frameRef"]["path"]]["screenshot"], "return.png")
        self.assertEqual(saved[frame["ownerObservationRef"]["path"]]["readObservation"],
                         observed["owner"]["readObservation"])
        gate.visible.assert_not_called()
        gate.receiver.assert_not_called()
        with self.assertRaisesRegex(GateError, "already recorded"):
            recorder.record_return(entry, "actual_return")

    def test_original_gate_exports_journal_and_always_uses_existing_cleanup_owner(self):
        from tooling.acceptance.gates.chat.device_search_runner import DeviceSearchGate, NativeTwoClientGate
        gate = object.__new__(DeviceSearchGate)
        gate.replay = SimpleNamespace(publish_journal=Mock())
        cleanup = {"processesReleased": True}
        with patch.object(NativeTwoClientGate, "cleanup_clients", return_value=cleanup) as release:
            self.assertIs(gate.cleanup_clients(), cleanup)
            gate.replay.publish_journal.assert_called_once_with()
            release.assert_called_once_with()
        gate.replay.publish_journal.side_effect = GateError("original journal refused")
        with patch.object(NativeTwoClientGate, "cleanup_clients", return_value=cleanup) as release:
            with self.assertRaisesRegex(GateError, "original journal refused"):
                gate.cleanup_clients()
            release.assert_called_once_with()
        primary = GateError("original cleanup failed")
        with patch.object(NativeTwoClientGate, "cleanup_clients", side_effect=primary) as release:
            with self.assertRaisesRegex(GateError, "original cleanup failed") as caught:
                gate.cleanup_clients()
            self.assertIs(caught.exception, primary)
            self.assertIn("original journal refused", primary.__notes__[0])
            release.assert_called_once_with()

    def test_original_gate_without_prepared_samples_still_cleans_up(self):
        from tooling.acceptance.gates.chat.device_search_runner import DeviceSearchGate, NativeTwoClientGate
        gate = object.__new__(DeviceSearchGate)
        cleanup = {"processesReleased": True}
        with patch.object(NativeTwoClientGate, "cleanup_clients", return_value=cleanup) as release:
            self.assertIs(gate.cleanup_clients(), cleanup)
            release.assert_called_once_with()

    def function_recorder(self):
        owner = {"identity": "actor-activation", "functionNavigationSequence": 4}
        gate = SimpleNamespace(
            common_fixture=SimpleNamespace(input_ref={"path": "input"}, verify_scope=Mock()),
            report=SimpleNamespace(runtime={"search": {}}), receiver=Mock(),
        )
        recorder = replay.DeviceSearchReplayRecorder(gate)
        recorder.record_frame = Mock(return_value={
            "owner": owner, "frameRef": {"path": "before"}, "ownerObservationRef": {"path": "owner"},
            "context": {"selectedRowKey": None, "scrollTop": 0},
            "presentation": {"model": {"groups": [{"rows": [
                {"rowKey": "function:security", "kind": "function"},
            ]}]}},
        })
        return recorder, recorder.begin_function("security", "function:security")

    def test_function_uses_actual_navigation_and_target_without_query_resolve_or_open_uuid(self):
        recorder, pending = self.function_recorder()
        view = {"identity": "actor-activation", "open": False, "functionNavigationSequence": 5}
        navigation = {"sequence": 5, "identity": view["identity"], "rowKey": pending["rowKey"],
                      "outcome": "executed", "destination": {"page": "settings", "tab": "security"}}
        target = {"page": "settings", "tab": "security", "group": "general"}
        recorder.gate.receiver.execute_script.return_value = target
        with patch.object(replay, "async_harness", side_effect=[
                view, {"accepted": True, "observation": navigation}, view,
        ]) as harness:
            observed = recorder.observe_function(pending, time.monotonic() + 30)
        self.assertEqual(observed, {"accepted": True, "navigation": navigation, "target": target})
        self.assertEqual([call.args[1] for call in harness.call_args_list],
                         ["deviceSearchPresentation", "deviceSearchFunctionNavigation", "deviceSearchPresentation"])
        recorder.gate.report.runtime["search"]["ui"] = {"target": {
            "rendering": {"assertionPassed": True, "originalObservation": observed},
            "screenshot": "original screenshot", "dom": "original DOM",
        }}
        recorder.persist = Mock(return_value={"path": "navigation"})
        entry = recorder.finish_function(pending, "target")
        self.assertEqual(entry["navigationSequence"], 5)
        self.assertNotIn("originalRequestId", entry)
        self.assertEqual(recorder.open_ids, set())
        payload = recorder.persist.call_args.args[1]
        self.assertEqual(payload["navigation"], navigation)
        self.assertEqual(payload["target"], target)
        self.assertEqual(payload["beforeFrameRef"], pending["frameRef"])

    def test_function_target_changed_during_observation_is_not_accepted(self):
        recorder, pending = self.function_recorder()
        view = {"identity": "actor-activation", "open": False, "functionNavigationSequence": 5}
        navigation = {"sequence": 5, "identity": view["identity"], "rowKey": pending["rowKey"],
                      "outcome": "executed", "destination": {"page": "settings", "tab": "security"}}
        recorder.gate.receiver.execute_script.return_value = {"page": "settings", "tab": "security"}
        for change in ({"identity": "another"}, {"open": True}, {"functionNavigationSequence": 6}):
            with self.subTest(change=change), patch.object(replay, "async_harness", side_effect=[
                    view, {"accepted": True, "observation": navigation}, {**view, **change},
            ]):
                self.assertEqual(recorder.observe_function(pending, time.monotonic() + 30),
                                 {"accepted": False, "reason": "original-function-target-stale"})

    def test_function_rejects_an_absent_or_nonfunction_row(self):
        recorder, _ = self.function_recorder()
        with self.assertRaises(GateError):
            recorder.begin_function("absent", "another")
        recorder.record_frame.return_value["presentation"]["model"]["groups"][0]["rows"][0]["kind"] = "message"
        with self.assertRaises(GateError):
            recorder.begin_function("wrong-kind", "function:security")

    def test_function_rejects_changed_operation_scope_or_pending_failed_target(self):
        for defect in ("sequence", "boolean", "scope", "row", "open", "rejected", "pending", "failed", "target"):
            recorder, pending = self.function_recorder()
            view = {"identity": "actor-activation", "open": False, "functionNavigationSequence": 5}
            navigation = {"sequence": 5, "identity": view["identity"], "rowKey": pending["rowKey"],
                          "outcome": "executed", "destination": {"page": "settings", "tab": "security"}}
            result = {"accepted": True, "observation": navigation}
            recorder.gate.receiver.execute_script.return_value = {"page": "settings", "tab": "security"}
            if defect == "sequence":
                view["functionNavigationSequence"] = navigation["sequence"] = 6
            elif defect == "boolean":
                view["functionNavigationSequence"] = navigation["sequence"] = True
            elif defect == "scope":
                navigation["identity"] = "another"
            elif defect == "row":
                navigation["rowKey"] = "another"
            elif defect == "open":
                view["open"] = True
            elif defect == "rejected":
                result["accepted"] = False
            elif defect in ("pending", "failed"):
                navigation["outcome"] = defect
            else:
                recorder.gate.receiver.execute_script.return_value = None
            with self.subTest(defect=defect), patch.object(replay, "async_harness", side_effect=[view, result]):
                if defect in ("pending", "failed", "target"):
                    self.assertFalse(recorder.observe_function(pending, time.monotonic() + 30)["accepted"])
                else:
                    with self.assertRaises(GateError):
                        recorder.observe_function(pending, time.monotonic() + 30)

    def test_more_uses_the_continuation_from_the_same_original_before_frame(self):
        owner = search_owner()
        gate = SimpleNamespace(common_fixture=SimpleNamespace(input_ref={"path": "input"}),
                               report=SimpleNamespace(runtime={"search": {}}))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        recorder.record_frame = Mock(return_value={"owner": owner})
        pending = recorder.begin_action("more", {"kind": "more"})
        self.assertEqual(pending["intent"], {"kind": "more", "continuation": "original-next"})
        self.assertEqual(recorder.record_frame.call_count, 1)
        self.assertEqual(owner["page"]["nextCursor"], "original-next")
        with self.assertRaises(GateError):
            recorder.begin_action("wrong", {"kind": "more", "continuation": "another"})
        owner["page"]["nextCursor"] = ""
        with self.assertRaises(GateError):
            recorder.begin_action("missing", {"kind": "more"})

    def test_original_action_keeps_cancelled_prelude_calls_and_cached_final_has_no_new_call(self):
        identity = search_owner()["identity"]
        intent = {"kind": "query", "value": "query", "admitted": True}
        def action(sequence, outcome, calls):
            return {"sequence": sequence, "identity": identity, "intent": intent,
                    "query": "query", "mode": "submit", "filter": "social",
                    "outcome": outcome, "truncated": False, "calls": calls}
        call = {"requestId": "actual-started-call", "identity": identity,
                "query": "query", "mode": "submit", "filter": "social",
                "locale": "en", "cursor": "", "refresh": False, "outcome": "pending"}
        before = {"identity": identity, "actionObservation": action(3, "settled", [])}
        after = {"identity": identity, "actionHistoryFloor": 2,
                 "actionHistory": [action(4, "cancelled", [call])],
                 "actionObservation": action(5, "settled", []),
                 # A previous displayed read is not a new started call.
                 "readObservation": search_owner()["readObservation"]}
        original = copy.deepcopy((before, after))
        result = replay.qualified_original_action(before, after, intent)
        self.assertEqual(result["requestIds"], ["actual-started-call"])
        self.assertEqual(result["actions"][0]["outcome"], "cancelled")
        self.assertEqual((before, after), original)
        result["actions"][0]["calls"].clear()
        self.assertEqual(len(after["actionHistory"][0]["calls"]), 1)
        before["actionObservation"] = after["actionHistory"][0]
        self.assertEqual(replay.qualified_original_action(before, after, intent)["requestIds"], [])

    def test_original_action_rejects_lost_scope_pending_truncated_duplicate_and_wrong_calls(self):
        identity = search_owner()["identity"]
        intent = {"kind": "submit"}
        call = {"requestId": "actual-started-call", "identity": identity, "query": "query",
                "mode": "submit", "filter": "social", "locale": "en", "cursor": "",
                "refresh": False, "outcome": "succeeded"}
        call["responseRead"] = {key: value for key, value in call.items() if key != "outcome"}
        call["responseRead"].update({"partition": "original", "sources": [{"sourceId": "actual-source"}]})
        action = {"sequence": 2, "identity": identity, "intent": intent,
                  "query": "query", "mode": "submit", "filter": "social",
                  "outcome": "settled", "truncated": False, "calls": [call]}
        before = {"identity": identity, "actionObservation": {"sequence": 1}}
        for defect in ("scope", "lost", "gap", "pending", "truncated", "duplicate",
                       "query", "identity", "call_pending", "intent", "budget",
                       "missing_response", "response_scope"):
            after = {"identity": identity, "actionHistoryFloor": 0, "actionHistory": [],
                     "actionObservation": copy.deepcopy(action)}
            last = after["actionObservation"]
            if defect == "scope":
                after["identity"] = "another"
            elif defect == "lost":
                after["actionHistoryFloor"] = 2
            elif defect == "gap":
                last["sequence"] = 3
            elif defect == "pending":
                last["outcome"] = "pending"
            elif defect == "truncated":
                last["truncated"] = True
            elif defect == "duplicate":
                last["calls"].append(copy.deepcopy(call))
            elif defect in ("query", "identity"):
                last["calls"][0][defect] = "different"
            elif defect == "call_pending":
                last["calls"][0]["outcome"] = "pending"
            elif defect == "intent":
                last["intent"] = {"kind": "refresh"}
            elif defect == "missing_response":
                last["calls"][0]["responseRead"] = None
            elif defect == "response_scope":
                last["calls"][0]["responseRead"]["filter"] = "messages"
            else:
                last["sequence"] = 1_000_000_000
            with self.subTest(defect=defect), self.assertRaises(GateError):
                replay.qualified_original_action(before, after, intent)

    def test_terminal_functions_and_error_frames_keep_actual_status_without_content_reads(self):
        for mode, status, query in (("functions", "idle", "隐私"), ("submit", "error", "...")):
            observed = original_frame()
            owner = observed["owner"]
            owner.update({"query": "", "draft": {"mode": mode, "query": query, "filter": "social"},
                          "status": status, "page": None, "readObservation": None})
            observed["dom"]["rows"] = []
            model = observed["presentation"]["model"]
            model.update({"query": query, "displayedQuery": query if mode == "functions" else "", "status": status,
                          "functionsMode": mode == "functions", "groups": [],
                          "filters": [{"id": "functions" if mode == "functions" else "social", "active": True}]})
            result = replay.original_frame_transport(observed)
            self.assertEqual(result["model"]["status"], status)
            self.assertEqual(result["model"]["query"], query)
            self.assertEqual(owner["query"], "")
            model["displayedQuery"] = "stale"
            with self.assertRaises(GateError):
                replay.original_frame_transport(observed)
            model["displayedQuery"] = query if mode == "functions" else ""
            model["groups"] = [{"key": "content", "rows": [{
                "kind": "moment", "rowKey": "unqualified", "title": "retained private body",
            }]}]
            with self.assertRaises(GateError):
                replay.original_frame_transport(observed)

    def test_frame_keeps_original_dom_order_and_owner_root_but_no_private_text(self):
        observation = original_frame()
        before = copy.deepcopy(observation)
        transported = replay.original_frame_transport(observation)
        self.assertEqual(observation, before)
        group = transported["model"]["groups"][0]
        self.assertEqual(group["groupId"], "social")
        self.assertNotIn("key", group)
        self.assertEqual([row["rowKey"] for row in group["rows"]], ["row-1", "row-0"])
        private, public = group["rows"]
        self.assertEqual(private["title"], "")
        self.assertNotIn("snippet", private)
        self.assertNotIn("copyText", private)
        self.assertFalse(private["copyable"])
        self.assertEqual(private["metaText"], "original author\ntime")
        self.assertEqual(public["copyText"], "title-0\nsnippet-0")
        self.assertEqual(set(transported), {"model", "labels", "theme"})

    def test_declared_public_no_store_post_and_comment_keep_original_presentation(self):
        for comment in (False, True):
            owner = public_search_owner(comment)
            before = copy.deepcopy(owner)
            observation = original_frame(owner)
            transported = replay.original_frame_transport(observation)
            with self.subTest(comment=comment):
                self.assertEqual(owner, before)
                self.assertEqual(observation["owner"]["page"]["items"][0], owner["page"]["items"][0])
                self.assertTrue(observation["owner"]["readObservation"]["reads"][0]["sources"][0]["noStore"])
                private, public = transported["model"]["groups"][0]["rows"]
                self.assertEqual(public["title"], "private diagnostic text")
                self.assertEqual(public["snippet"], "private diagnostic snippet")
                self.assertEqual(public["copyText"], "title-0\nsnippet-0")
                self.assertEqual(private["title"], "")
                self.assertNotIn("title", observation["owner"]["page"]["items"][1])

    def test_no_store_public_lookalikes_still_require_common_sample_text(self):
        for defect in ("source", "binding", "namespace", "kind", "anchor", "parent"):
            owner = public_search_owner(comment=True)
            row = owner["readObservation"]["rows"][0]
            source = owner["readObservation"]["reads"][0]["sources"][0]
            if defect == "source":
                source["sourceId"] = "lookalike.public"
                row["sourceId"] = source["sourceId"]
                owner["page"]["items"][0]["sourceId"] = source["sourceId"]
            elif defect == "binding":
                source["bindingId"] = "lookalike.read"
            elif defect == "namespace":
                row["resource"]["authorityNamespace"] = "social:public:station example"
            elif defect == "kind":
                row["resource"]["kind"] = "message"
            elif defect == "anchor":
                row["resource"]["anchor"]["id"] = "different"
            else:
                row["resource"]["parent"]["authorityNamespace"] = "social:public:other.example"
            observation = original_frame(owner)
            transported = replay.original_frame_transport(observation)
            with self.subTest(defect=defect):
                self.assertNotIn("title", observation["owner"]["page"]["items"][0])
                public = transported["model"]["groups"][0]["rows"][1]
                self.assertEqual(public["title"], "")
                self.assertNotIn("snippet", public)
                self.assertNotIn("copyText", public)
                self.assertFalse(public["copyable"])

    def test_frame_rejects_partial_wrong_query_filter_resource_and_changed_order(self):
        for change in ("order", "missing", "duplicate", "resource", "query", "displayed",
                       "filter", "status", "progressive", "opening", "functions"):
            observation = original_frame()
            model = observation["presentation"]["model"]
            rows = model["groups"][0]["rows"]
            if change == "order":
                rows.reverse()
            elif change == "missing":
                rows.pop()
            elif change == "duplicate":
                rows.append(copy.deepcopy(rows[0]))
            elif change == "resource":
                rows[0]["resource"]["id"] = "different"
            elif change == "query":
                model["query"] = "different"
            elif change == "displayed":
                model["displayedQuery"] = "different"
            elif change == "filter":
                model["filters"].append({"id": "messages", "active": True})
            elif change == "status":
                model["status"] = "loading"
            else:
                model[{"progressive": "isProgressive", "opening": "opening",
                       "functions": "functionsMode"}[change]] = True
            with self.subTest(change=change), self.assertRaises(GateError):
                replay.original_frame_transport(observation)

    def test_recorded_frame_uses_one_original_capture_and_a_separate_root_owner_ref(self):
        observation = original_frame()
        gate = SimpleNamespace(
            report=SimpleNamespace(runtime={"search": {"ui": {}}}),
            common_fixture=SimpleNamespace(input_ref={"path": "input"}, verify_scope=Mock()),
            receiver=SimpleNamespace(find_elements=Mock(return_value=[object()])),
        )
        recorder = replay.DeviceSearchReplayRecorder(gate)
        def visible(name, predicate, **kwargs):
            self.assertTrue(predicate())
            self.assertEqual(kwargs["observation"], recorder.observe_frame)
            gate.report.runtime["search"]["ui"][name] = {
                "rendering": {"originalObservation": observation, "assertionPassed": True},
                "screenshot": {"path": "same-transaction.png"}, "dom": {"path": "same-transaction.html"},
            }
        gate.visible = Mock(side_effect=visible)
        saved = {}
        def persist(_gate, name, payload):
            saved[name] = copy.deepcopy(payload)
            return {"path": name}
        with patch.object(replay, "persist_fixture_artifact", side_effect=persist):
            pending = recorder.begin_open("opened", "row-1")
            with self.assertRaises(GateError):
                recorder.record_frame("opened_before_open")
        self.assertEqual(gate.visible.call_count, 1)
        owner_ref = pending["ownerObservationRef"]
        self.assertEqual(saved[owner_ref["path"]], observation["owner"])
        frame = saved[pending["frameRef"]["path"]]
        self.assertEqual(frame["ownerObservationRef"], owner_ref)
        self.assertNotIn("owner", frame)
        self.assertEqual(frame["screenshot"], {"path": "same-transaction.png"})
        self.assertEqual(frame["dom"], {"path": "same-transaction.html"})
        self.assertEqual(recorder.frames[0]["frameRef"], pending["frameRef"])

    def test_original_frame_publication_race_retries_without_a_second_product_action(self):
        observation = original_frame()
        gate = SimpleNamespace(report=SimpleNamespace(runtime={"search": {}}),
                               common_fixture=SimpleNamespace(input_ref={}),
                               presentation_frame=Mock(return_value=observation["presentation"]))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        recorder.observe_search = Mock(return_value={
            key: value for key, value in observation.items() if key != "presentation"
        })
        self.assertTrue(recorder.observe_frame(time.monotonic() + 30)["accepted"])
        observation["presentation"]["model"]["query"] = "different"
        self.assertFalse(recorder.observe_frame(time.monotonic() + 30)["accepted"])
        self.assertEqual(gate.presentation_frame.call_count, 2)

    def test_two_original_clicks_share_one_result_frame_and_keep_distinct_before_captures(self):
        live = original_frame()
        gate = SimpleNamespace(
            report=SimpleNamespace(runtime={"search": {"ui": {}}}),
            common_fixture=SimpleNamespace(input_ref={"path": "input"}, verify_scope=Mock()),
            receiver=SimpleNamespace(find_elements=Mock(return_value=[object()])),
        )
        recorder = replay.DeviceSearchReplayRecorder(gate)
        def visible(name, predicate, **_kwargs):
            self.assertTrue(predicate())
            gate.report.runtime["search"]["ui"][name] = {
                "rendering": {"originalObservation": copy.deepcopy(live), "assertionPassed": True},
                "screenshot": {"path": name + ".png"}, "dom": {"path": name + ".html"},
            }
        gate.visible = Mock(side_effect=visible)
        saved = {}
        def persist(_gate, name, payload):
            saved[name] = copy.deepcopy(payload)
            return {"path": name}
        with patch.object(replay, "persist_fixture_artifact", side_effect=persist):
            frame = recorder.record_frame("results")
            first = recorder.begin_open("row-one", "row-1", frame=frame)
            live["owner"]["openRequestId"] = "first-actual-open"
            live["dom"]["context"] = {"selectedRowKey": "row-0", "scrollTop": 3}
            live["presentation"]["model"]["selectedKey"] = "row-0"
            second = recorder.begin_open("row-zero", "row-0")
            self.assertEqual(len(recorder.frames), 1)
            live["owner"]["readObservation"]["reads"][0]["requestId"] = "new-original-read"
            live["owner"]["readObservation"]["rows"][0]["requestId"] = "new-original-read"
            third = recorder.begin_open("new-read", "row-0")
        self.assertEqual(len(recorder.frames), 2)
        self.assertEqual(first["frameRef"], second["frameRef"])
        self.assertNotEqual(first["beforeObservationRef"], second["beforeObservationRef"])
        self.assertEqual(first["returnContext"]["selectedRowKey"], "row-1")
        self.assertEqual(second["returnContext"]["selectedRowKey"], "row-0")
        self.assertEqual(second["previousOpenId"], "first-actual-open")
        self.assertNotEqual(third["frameRef"], frame["frameRef"])
        for pending in (first, second):
            before = saved[pending["beforeObservationRef"]["path"]]
            self.assertEqual(before["frameRef"], frame["frameRef"])
            self.assertEqual(before["context"], pending["returnContext"])
        self.assertEqual(gate.visible.call_count, 4)

    def test_existing_result_frame_rejects_changed_issuance_content_scope_and_environment(self):
        original = original_frame()
        frame = {
            "owner": copy.deepcopy(original["owner"]),
            "presentation": replay.original_frame_transport(original),
            "displayedRows": copy.deepcopy(original["dom"]["rows"]),
            "viewport": copy.deepcopy(original["presentation"]["geometry"]["viewport"]),
            "environment": original["presentation"].get("environment"),
        }
        self.assertTrue(replay.same_result_frame(frame, original))
        for field in ("read", "scope", "content", "order", "viewport", "theme"):
            changed = copy.deepcopy(original)
            if field == "read":
                changed["owner"]["readObservation"]["reads"][0]["requestId"] = "another-read"
                changed["owner"]["readObservation"]["rows"][0]["requestId"] = "another-read"
            elif field == "scope":
                changed["owner"]["identity"] = "another-activation"
            elif field == "content":
                changed["presentation"]["model"]["groups"][0]["rows"][1]["title"] = "changed"
            elif field == "order":
                changed["dom"]["rows"].reverse()
            elif field == "viewport":
                changed["presentation"]["geometry"]["viewport"]["width"] = 520
            else:
                changed["presentation"]["environment"] = {"theme": "dark", "locale": "en"}
            with self.subTest(field=field):
                try:
                    matched = replay.same_result_frame(frame, changed)
                except GateError:
                    matched = False
                self.assertFalse(matched)

    def test_complete_multi_read_vector_is_kept_and_private_text_is_not_transport(self):
        owner = search_owner()
        before = copy.deepcopy(owner)
        result = replay.qualified_search_owner(owner)
        self.assertEqual(owner, before)
        self.assertEqual(result["readObservation"], owner["readObservation"])
        self.assertEqual(result["textDigests"], owner["textDigests"])
        self.assertEqual(result["page"]["items"][0], owner["page"]["items"][0])
        self.assertNotIn("title", result["page"]["items"][1])
        self.assertNotIn("snippet", result["page"]["items"][1])
        self.assertEqual(result["page"]["nextCursor"], "original-next")

    def test_pending_wrong_intent_or_missing_original_observation_never_qualifies(self):
        for field, value in (("open", False), ("currentIntent", False), ("status", "loading"),
                             ("readObservation", None), ("textDigests", {"accepted": False})):
            with self.subTest(field=field):
                self.assertIsNone(replay.qualified_search_owner({**search_owner(), field: value}))

    def test_empty_response_keeps_its_actual_completed_read(self):
        owner = search_owner()
        owner["readObservation"]["rows"] = []
        owner["page"]["items"] = []
        owner["textDigests"]["rows"] = []
        self.assertIsNotNone(replay.qualified_search_owner(owner))
        owner["readObservation"]["responseRead"] = None
        with self.assertRaises(GateError):
            replay.qualified_search_owner(owner)

    def test_wrong_row_vector_digest_or_progressive_frame_is_rejected(self):
        def mutation(owner, field):
            if field == "duplicate":
                owner["readObservation"]["reads"].append(owner["readObservation"]["reads"][0])
            elif field == "missing-page":
                owner["page"]["items"].pop()
            elif field == "digest-row":
                owner["textDigests"]["rows"][1]["rowRead"] = owner["readObservation"]["rows"][0]
            elif field == "source":
                owner["readObservation"]["rows"][1]["sourceId"] = "another-source"
            elif field == "progressive":
                owner["readObservation"]["rows"][1]["stage"] = "progressive"
            else:
                owner["readObservation"]["reads"][1][field] = "different"
        for field in ("duplicate", "missing-page", "digest-row", "source", "progressive",
                      "identity", "query", "mode", "filter"):
            with self.subTest(field=field), self.assertRaises(GateError):
                owner = search_owner()
                mutation(owner, field)
                replay.qualified_search_owner(owner)

    def test_open_requires_actual_new_uuid_and_exact_row_and_full_read(self):
        owner = search_owner()
        opened = original_open(owner)
        self.assertEqual(replay.qualify_original_open(owner, "row-1", opened, "previous-open"),
                         opened["observation"])
        for field, value in (("requestId", "previous-open"), ("identity", "old-activation"),
                             ("rowRead", owner["readObservation"]["rows"][0]),
                             ("resource", owner["page"]["items"][0]["resource"]),
                             ("sourceId", "other"), ("phase", "resolve"), ("outcome", "cancelled"),
                             ("resolved", {"resolverBinding": "invented", "resource": {}})):
            with self.subTest(field=field), self.assertRaises(GateError):
                replay.qualify_original_open(owner, "row-1", {
                    **opened, "observation": {**opened["observation"], field: value},
                }, "previous-open")
        changed = copy.deepcopy(opened)
        changed["observation"]["read"]["sources"].pop()
        with self.assertRaises(GateError):
            replay.qualify_original_open(search_owner(), "row-1", changed, "previous-open")

    def test_observer_reads_original_ports_once_without_query_resolve_or_open(self):
        owner = search_owner()
        for association in owner["readObservation"]["rows"]:
            resource = association["resource"]
            resource.update(kind="message", conversationId="conversation", messageId=resource["id"],
                            authorityNamespace="station:station", anchor={"kind": "message", "id": resource["id"]})
        opened = original_open(owner)
        opened["observation"]["resolved"]["resolverBinding"] = "messaging.device.open"
        operation = opened["observation"]
        target_observation = {
            "accepted": True, "originalRequestId": "actual-open", "identity": owner["identity"],
            "actorId": "alice", "sessionEpoch": 2, "generation": operation["generation"],
            "rowKey": "row-1", "sourceId": operation["sourceId"],
            "readRequestId": operation["read"]["requestId"], "read": operation["read"],
            "requested": operation["resource"], "resolved": operation["resolved"]["resource"],
            "resolverBinding": "messaging.device.open",
        }
        gate = SimpleNamespace(receiver=object(), common_fixture=SimpleNamespace(
            input_ref={"path": "input"}, actor_scope={"alice": {
                "readIdentity": owner["identity"], "actorId": "alice", "sessionEpoch": 2,
            }},
        ), report=SimpleNamespace(runtime={"search": {}}))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        pending = {"owner": owner, "rowKey": "row-1", "previousOpenId": "previous-open"}
        with patch.object(replay, "async_harness", side_effect=[
            {"open": False, "identity": owner["identity"], "openRequestId": "actual-open"}, opened, target_observation,
        ]) as harness, patch.object(replay, "call_async_harness") as target:
            result = recorder.observe_open(pending, time.monotonic() + 30)
        self.assertTrue(result["accepted"])
        self.assertEqual([call.args[1] for call in harness.call_args_list],
                          ["deviceSearchPresentation", "deviceSearchOpenObservation", "observeSearchTarget"])
        self.assertEqual(result["target"], target_observation)
        target.assert_not_called()
        self.assertGreater(harness.call_args_list[0].kwargs["timeout"],
                           harness.call_args_list[1].kwargs["timeout"])

    def test_same_owner_with_an_old_dom_cannot_qualify_a_frame(self):
        owner = search_owner()
        dom = {"displayedQuery": "query", "query": "query", "rows": [
            {"rowKey": row["rowKey"], "sourceId": row["sourceId"],
             "id": row["resource"]["id"], "kind": row["resource"]["kind"]}
            for row in owner["readObservation"]["rows"]
        ]}
        receiver = SimpleNamespace(execute_script=lambda script: copy.deepcopy(dom))
        gate = SimpleNamespace(receiver=receiver, common_fixture=SimpleNamespace(
            input_ref={}, actor_scope={"alice": {"readIdentity": owner["identity"]}},
        ), report=SimpleNamespace(runtime={"search": {}}))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        with patch.object(replay, "async_harness", return_value=owner):
            self.assertTrue(recorder.observe_search(time.monotonic() + 30)["accepted"])
            dom["displayedQuery"] = "old"
            self.assertFalse(recorder.observe_search(time.monotonic() + 30)["accepted"])
            dom["displayedQuery"] = "query"
            dom["rows"].reverse()
            self.assertTrue(recorder.observe_search(time.monotonic() + 30)["accepted"])
            dom["rows"][0]["id"] = "old-object"
            self.assertFalse(recorder.observe_search(time.monotonic() + 30)["accepted"])

    def test_local_function_dom_uses_actual_draft_and_refuses_stale_or_retained_content(self):
        owner = search_owner()
        owner.update({"query": "", "status": "idle", "currentIntent": False,
                      "draft": {"query": "隐私", "mode": "functions", "filter": "social"},
                      "page": None, "readObservation": None})
        original = copy.deepcopy(owner)
        dom = {"query": "隐私", "displayedQuery": "隐私", "rows": []}
        receiver = SimpleNamespace(execute_script=lambda script: copy.deepcopy(dom))
        gate = SimpleNamespace(receiver=receiver, common_fixture=SimpleNamespace(
            input_ref={}, actor_scope={"alice": {"readIdentity": owner["identity"]}},
        ), report=SimpleNamespace(runtime={"search": {}}))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        with patch.object(replay, "async_harness", return_value=owner):
            observed = recorder.observe_search(time.monotonic() + 30)
            self.assertTrue(observed["accepted"])
            self.assertEqual(observed["owner"], original)
            self.assertEqual(owner, original)
            for stale in ("", "previous content query"):
                dom["displayedQuery"] = stale
                self.assertFalse(recorder.observe_search(time.monotonic() + 30)["accepted"])
            dom["displayedQuery"] = "隐私"
            dom["rows"] = [{"rowKey": "private", "id": "post-1", "kind": "social-post",
                            "sourceId": "private-source"}]
            self.assertFalse(recorder.observe_search(time.monotonic() + 30)["accepted"])
            dom["rows"] = []
            owner["page"] = {"items": [{"title": "retained private body"}]}
            self.assertFalse(recorder.observe_search(time.monotonic() + 30)["accepted"])
            owner["page"] = None
            owner["identity"] = "another activation"
            with self.assertRaisesRegex(GateError, "actor activation changed"):
                recorder.observe_search(time.monotonic() + 30)

    def test_exhausted_original_deadline_never_calls_a_port(self):
        gate = SimpleNamespace(receiver=object(), report=SimpleNamespace(runtime={"search": {}}),
                               common_fixture=SimpleNamespace(input_ref={}))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        with patch.object(replay, "async_harness") as harness, self.assertRaises(GateError):
            recorder.observe_search(time.monotonic() - 1)
        harness.assert_not_called()

    def test_file_and_aggregate_budgets_fail_before_the_original_writer(self):
        gate = SimpleNamespace(report=SimpleNamespace(runtime={"search": {}}),
                               common_fixture=SimpleNamespace(input_ref={}))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        with patch.object(replay, "persist_fixture_artifact", return_value={"path": "small"}) as persist:
            recorder.persist("small", {"value": "small"})
            size = recorder.artifact_bytes
            with patch.object(replay, "MAX_ARTIFACT_BYTES", 1), self.assertRaises(GateError):
                recorder.persist("oversized", {"value": "too large"})
            with patch.object(replay, "MAX_REPLAY_BYTES", size), self.assertRaises(GateError):
                recorder.persist("aggregate", {"value": "another"})
        self.assertEqual(persist.call_count, 1)
        self.assertEqual(recorder.artifact_bytes, size)

    def archived_observation_gate(self):
        capture = {
            "rendering": {"assertionPassed": True, "searchOpen": True,
                          "originalObservation": original_frame()},
            "screenshot": {"path": "original.png"}, "dom": {"path": "original.html"},
        }
        gate = SimpleNamespace(
            report=SimpleNamespace(runtime={"search": {"ui": {"original": capture}}}, evidence={
                "common-identities": {"path": "identities"},
            }),
            common_fixture=SimpleNamespace(input_ref={"path": "input"}, bindings={}, scope={
                "replayRequirements": {"version": 1, "assertions": ["original"],
                    "operations": [{"id": "function", "kind": "function-navigation",
                                    "rowKey": "function-row"}]},
            }),
        )
        recorder = replay.DeviceSearchReplayRecorder(gate)
        recorder.entries.append({"name": "function", "kind": "function-navigation",
                                 "rowKey": "function-row", "navigationRef": {"path": "navigation"}})
        return gate, recorder, capture

    def test_final_report_archives_complete_observation_through_real_writer_once(self):
        import tempfile
        from pathlib import Path
        from tooling.acceptance.core.evidence_store import EvidenceStore
        from tooling.acceptance.gates.chat import device_search_fixture as fixture

        gate, recorder, capture = self.archived_observation_gate()
        before = copy.deepcopy(capture)
        with tempfile.TemporaryDirectory() as directory:
            store = EvidenceStore(Path(directory), worktree=fixture.REPO_ROOT)
            run = store.begin_run("test-search-observation-archive", source={})
            self.addCleanup(run.close)
            gate.gate_id = run.gate_id
            with patch.dict(fixture.os.environ, run.subprocess_environment()):
                reference = recorder.publish_journal()
                archived_ref = capture["rendering"]["originalObservationRef"]
                archived = store.read_json(ArtifactRef.from_dict(archived_ref))
                self.assertEqual(archived, fixture.search_transport({
                    "artifactKind": "search-original-capture-observation",
                    "inputRef": gate.common_fixture.input_ref, "captureName": "original",
                    "screenshot": before["screenshot"], "dom": before["dom"],
                    "observation": before["rendering"]["originalObservation"],
                }))
                self.assertEqual(capture, {
                    **before, "rendering": {"assertionPassed": True, "searchOpen": True,
                                           "originalObservationRef": archived_ref},
                })
                size, evidence = recorder.artifact_bytes, copy.deepcopy(gate.report.evidence)
                self.assertEqual(recorder.publish_journal(), reference)
                self.assertEqual(recorder.artifact_bytes, size)
                self.assertEqual(gate.report.evidence, evidence)
                with self.assertRaisesRegex(GateError, "already frozen"):
                    recorder.persist("late", {"value": "late"})

    def test_failed_archive_or_journal_keeps_every_original_inline_observation(self):
        for failed_name in ("replay-observation-second", "replay-journal"):
            gate, recorder, capture = self.archived_observation_gate()
            gate.report.runtime["search"]["ui"]["second"] = copy.deepcopy(capture)
            before = copy.deepcopy(gate.report.runtime["search"]["ui"])
            def persist(_gate, name, payload):
                if name == failed_name:
                    raise GateError("original persistence refused")
                return {"path": name}
            with self.subTest(failed_name=failed_name), patch.object(
                    replay, "persist_fixture_artifact", side_effect=persist):
                with self.assertRaisesRegex(GateError, "original persistence refused"):
                    recorder.publish_journal()
            self.assertIsNone(recorder.journal_ref)
            self.assertEqual(gate.report.runtime["search"]["ui"], before)
            self.assertEqual(gate.report.runtime["search"]["originalReplay"]["state"], "recording")

    def test_observation_archive_respects_original_budget_without_losing_inline_data(self):
        gate, recorder, capture = self.archived_observation_gate()
        before = copy.deepcopy(capture)
        with patch.object(replay, "MAX_ARTIFACT_BYTES", 1), patch.object(
                replay, "persist_fixture_artifact") as writer:
            with self.assertRaisesRegex(GateError, "artifact budget exceeded"):
                recorder.publish_journal()
        writer.assert_not_called()
        self.assertIsNone(recorder.journal_ref)
        self.assertEqual(capture, before)

    def test_original_capture_retries_changed_observation_and_repaints_its_new_image(self):
        from pathlib import Path
        from tooling.acceptance.gates.chat import device_search_runner as desktop
        from tooling.acceptance.core.evidence import new_report
        from tooling.acceptance import search_capture

        gate = object.__new__(desktop.DeviceSearchGate)
        gate.report = new_report(gate.gate_id)
        gate.report.runtime["search"] = {"ui": {}}
        gate.report.add_evidence_file = Mock(return_value={"path": "controlled"})
        gate.evidence_dir = None
        gate.step = lambda name, action, *args: action()
        gate.record_geometry = Mock()
        gate.save_screenshot = Mock()
        gate.save_dom = Mock()
        session = Mock()
        session.execute_async_script.return_value = True
        session.get_page_source.return_value = "controlled DOM"
        gate.clients = {"alice": session}
        gate.surface = Mock(side_effect=lambda: {
            "painted": True, "loading": False, "busy": False, "query": "query",
            "searchOpen": True, "domRevision": 0,
        })
        observer = Mock(side_effect=[
            {"accepted": True, "originalRequestId": "old"},
            {"accepted": True, "originalRequestId": "new"},
            {"accepted": True, "originalRequestId": "new"},
            {"accepted": True, "originalRequestId": "new"},
        ])

        def wait(action, label, timeout):
            for _ in range(2):
                result = action()
                if result:
                    return result
            self.fail("changed original operation was accepted or not repainted")

        with patch.object(desktop, "wait_until", side_effect=wait), patch.object(Path, "write_text"):
            gate.visible("original-operation", lambda: True, observation=observer)
        self.assertEqual(session.save_screenshot.call_count, 2)
        self.assertEqual(session.execute_async_script.call_count, 2)
        self.assertEqual(observer.call_count, 4)
        self.assertTrue(all(call.args[0] == observer.call_args.args[0] for call in observer.call_args_list))
        self.assertEqual(gate.report.runtime["search"]["ui"]["original-operation"]["rendering"]
                         ["originalObservation"]["originalRequestId"], "new")
        self.assertEqual(session.execute_script.call_args.args, (search_capture.CAPTURE_END_JS,))

    def test_each_loaded_body_is_bound_to_one_prewrite_receipt_in_original_order(self):
        post_text, comment_text = "原帖", "原评论"
        samples = {
            "post": SimpleNamespace(kind="social-post", audience="FRIENDS", parent_key=None),
            "comment": SimpleNamespace(kind="social-comment", audience="FRIENDS", parent_key="post"),
        }
        bindings = {
            key: {"sampleKey": key, "resourceIdSha256": replay.text_digest(key)["sha256"],
                  "textDigest": replay.text_digest(text), "parentId": "post" if key == "comment" else None}
            for key, text in (("post", post_text), ("comment", comment_text))
        }
        gate = SimpleNamespace(common_fixture=SimpleNamespace(
            input_ref={"path": "input"}, bindings=bindings, sample=lambda key: samples[key],
            actor_scope={"bob": {"actorId": "bob"}},
        ), report=SimpleNamespace(runtime={"search": {}}, evidence={
            "common-receipt-post": {"path": "post-write"},
            "common-receipt-comment": {"path": "comment-write"},
        }))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        target = {"originalRequestId": "actual-open", "resolverBinding": "social.device.open",
                  "post": {"id": "post", "authorId": "bob", "body": replay.text_digest(post_text)},
                  "comments": [{"id": "comment", "postId": "post", "authorId": "bob",
                                "replyToCommentId": "", "body": replay.text_digest(comment_text)}]}
        with patch.object(replay, "persist_fixture_artifact", return_value={"path": "readback"}) as persist:
            bodies = recorder.bind_bodies(target, {"path": "actual-target"})
            self.assertEqual([body["id"] for body in bodies], ["post", "comment"])
            self.assertEqual(bodies[1]["parentReceiptRef"], {"path": "post-write"})
            self.assertEqual(persist.call_args.args[2]["readback"]["postIdSha256"],
                             replay.text_digest("post")["sha256"])
            for field, value in (("body", replay.text_digest("replacement")),
                                 ("authorId", "another"), ("postId", "another"),
                                 ("id", "unwritten"), ("replyToCommentId", "unbound-reply")):
                with self.subTest(field=field), self.assertRaises(GateError):
                    changed = copy.deepcopy(target)
                    changed["comments"][0][field] = value
                    recorder.bind_bodies(changed, {"path": "actual-target"})
        self.assertEqual(bindings["comment"]["textDigest"], replay.text_digest(comment_text))

    def test_messaging_full_loaded_window_and_thread_bind_original_receipts(self):
        from tooling.acceptance.gates.chat.device_search_fixture import SearchSample

        samples = {sample.key: sample for sample in (
            SearchSample("root", "message", "原始消息"),
            SearchSample("filler", "message", "原始后续消息"),
            SearchSample("reply", "message", "原始回复", parent_key="root"),
        )}
        bindings = {key: {
            "sampleKey": key, "resourceId": key,
            "resourceIdSha256": replay.text_digest(key)["sha256"],
            "textDigest": replay.text_digest(sample.text), "parentId": sample.parent_key,
        } for key, sample in samples.items()}
        gate = SimpleNamespace(common_fixture=SimpleNamespace(
            input_ref={"path": "input"}, scope={"conversationId": "conversation"},
            bindings=bindings, sample=lambda key: samples[key], actor_scope={"bob": {"actorId": "bob"}},
        ), report=SimpleNamespace(runtime={"search": {}}, evidence={
            "common-receipt-" + key: {"path": key + "-write"} for key in samples
        }))
        recorder = replay.DeviceSearchReplayRecorder(gate)
        messages = [{
            "id": key, "authorId": "bob", "conversationId": "conversation",
            "body": replay.text_digest(sample.text),
            **({"threadRootUlid": "root", "replyToUlid": "root"} if sample.parent_key else {}),
        } for key, sample in samples.items()]
        target = {
            "originalRequestId": "actual-open", "resolverBinding": "messaging.device.open",
            "destination": {"kind": "thread", "conversationId": "conversation", "rootId": "root", "replyId": "reply"},
            "conversation": {"conversationId": "conversation"}, "window": {"loaded": True},
            "messages": messages, "thread": {"replies": [copy.deepcopy(messages[-1])]},
        }
        with patch.object(replay, "persist_fixture_artifact", return_value={"path": "readback"}) as persist:
            result = recorder.bind_message_bodies(target, {"path": "original-target"})
            self.assertEqual([body["id"] for body in result], ["root", "filler", "reply"])
            self.assertEqual(result[-1]["parentReceiptRef"], {"path": "root-write"})
            self.assertEqual(persist.call_args.args[2]["readback"]["threadRootMessageId"], "root")
            self.assertEqual(persist.call_args.args[2]["originalRequestId"], "actual-open")
            for field, value in (("body", replay.text_digest("replacement")), ("authorId", "other"),
                                 ("conversationId", "other"), ("id", "unwritten"),
                                 ("threadRootUlid", "other"), ("replyToUlid", "other")):
                changed = copy.deepcopy(target)
                changed["messages"][-1][field] = value
                changed["thread"]["replies"] = [copy.deepcopy(changed["messages"][-1])]
                with self.subTest(field=field), self.assertRaises(GateError):
                    recorder.bind_message_bodies(changed, {"path": "original-target"})
            mixed = copy.deepcopy(target)
            mixed["thread"]["replies"][0]["body"] = replay.text_digest("other")
            with self.assertRaises(GateError):
                recorder.bind_message_bodies(mixed, {"path": "original-target"})
            duplicate = copy.deepcopy(target)
            duplicate["messages"].append(duplicate["messages"][0])
            with self.assertRaises(GateError):
                recorder.bind_message_bodies(duplicate, {"path": "original-target"})

    def test_return_proof_requires_the_preopen_context_and_finite_positions(self):
        from tooling.acceptance import search_capture

        before = {"query": "query", "filter": "messages", "selected": "original-row",
                  "selectedRowKey": "original-key", "anchorRowKey": "original-key",
                  "activeDescendant": "original-active", "items": [{"id": "original-row", "sourceId": "original"}],
                  "anchor": "original-row", "scrollTop": 22, "anchorTop": 99}
        self.assertTrue(search_capture.search_return_context_matches(before, copy.deepcopy(before)))
        for field, value in (("query", "other"), ("filter", "other"), ("selected", "other"),
                             ("selectedRowKey", "other"), ("anchorRowKey", "other"),
                             ("activeDescendant", "other"), ("items", []), ("anchor", "other"),
                             ("scrollTop", 0), ("anchorTop", float("nan")), ("scrollTop", True)):
            with self.subTest(field=field):
                self.assertFalse(search_capture.search_return_context_matches(before, {**before, field: value}))
        self.assertFalse(search_capture.search_return_context_matches({}, before))


if __name__ == "__main__":
    unittest.main()
