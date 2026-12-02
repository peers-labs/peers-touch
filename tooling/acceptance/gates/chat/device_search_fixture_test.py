"""Source counterexamples for the common input; never Native proof."""
import copy
import json
import tempfile
import unittest
from dataclasses import FrozenInstanceError
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.core import GateError
from tooling.acceptance.core.evidence_store import EvidenceStore
from tooling.acceptance.gates.chat import device_search_fixture as fixture
from tooling.acceptance.gates.chat.device_search_replay import DeviceSearchReplayRecorder


class CommonTransportPersistenceTests(unittest.TestCase):
    """Use the real writer/redactor; no Harness or product proof is claimed."""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.store = EvidenceStore(Path(temporary.name), worktree=fixture.REPO_ROOT)
        self.run = self.store.begin_run("test-search-transport", source={})
        self.addCleanup(self.run.close)
        self.run.configure_redaction(("synthetic-credential-canary",))
        environment = patch.dict(fixture.os.environ, self.run.subprocess_environment())
        environment.start()
        self.addCleanup(environment.stop)
        self.gate = SimpleNamespace(gate_id=self.run.gate_id, report=SimpleNamespace(evidence={}))

    def test_real_writer_preserves_all_declared_public_identifiers(self):
        payload = {
            "metadata": {field: f"public-{index}" for index, field in enumerate(fixture._TRANSPORT["fields"])},
            "samples": [sample.to_dict() for sample in fixture.chat_samples("中文😀", "sample", 1)],
            "objectKey": "opened-window", "rowKey": "opaque-row",
            "model": {"selectedKey": "opaque-row", "groupTitleKey": "results",
                      "groups": [{"key": "messages", "labelKey": "message-label",
                                  "rows": [{"rowKey": "opaque-row", "zoneKey": "messages"}]}]},
            "context": {"selectedRowKey": "opaque-row", "anchorRowKey": "visible-anchor"},
        }
        reference = fixture.persist_fixture_artifact(self.gate, "input", payload)
        stored = json.loads((self.run.run_dir / reference["path"]).read_text())
        self.assertEqual(stored, fixture.search_transport(payload))
        self.assertEqual(stored["payload"]["objectId"], "opened-window")
        self.assertEqual(stored["payload"]["samples"][0]["sampleId"], "message")
        self.assertEqual(stored["payload"]["model"]["groups"][0]["groupId"], "messages")
        self.assertEqual(stored["payload"]["context"]["anchorRowId"], "visible-anchor")
        self.assertNotIn("[REDACTED]", json.dumps(stored))
        self.assertEqual(payload["model"]["groups"][0]["key"], "messages")

    def test_unknown_secret_fields_and_public_field_secret_values_still_fail(self):
        for index, payload in enumerate((
            {"key": "unclassified-key"},
            {"objectKey": "synthetic-credential-canary"},
            {"rows": [{"rowKey": "synthetic-credential-canary"}]},
            {"context": {"anchorRowKey": "synthetic-credential-canary"}},
            {"apiKey": "synthetic-api-value"},
        )):
            with self.subTest(payload=payload), self.assertRaisesRegex(GateError, "changed during"):
                fixture.persist_fixture_artifact(self.gate, f"rejected-{index}", payload)
            self.assertNotIn(f"common-rejected-{index}", self.gate.report.evidence)

    def test_mixed_transport_names_and_non_text_identifiers_are_rejected(self):
        for index, payload in enumerate((
            {"rowKey": "one", "rowId": "two"}, {"rowKey": {"secret": "value"}},
            {"context": {"anchorRowKey": "one", "anchorRowId": "two"}},
            {"context": {"anchorRowKey": {"secret": "value"}}},
            {"model": {"groups": [{"key": "one", "groupId": "two"}]}},
        )):
            with self.subTest(payload=payload), self.assertRaises(GateError):
                fixture.persist_fixture_artifact(self.gate, f"invalid-{index}", payload)

    def test_real_writer_preserves_absent_scroll_anchor(self):
        payload = {"context": {"anchorRowKey": None, "selectedRowKey": None, "scrollTop": 17}}
        reference = fixture.persist_fixture_artifact(self.gate, "no-anchor", payload)
        stored = json.loads((self.run.run_dir / reference["path"]).read_text())["payload"]
        self.assertEqual(stored["context"], {
            "anchorRowId": None, "selectedRowId": None, "scrollTop": 17,
        })

    def test_original_journal_survives_real_redaction_and_keeps_missing_operations_explicit(self):
        self.gate.report.runtime = {"search": {}}
        input_ref = fixture.persist_fixture_artifact(self.gate, "input", {"samples": []})
        fixture.persist_fixture_artifact(self.gate, "identities", {"actors": {}})
        self.gate.common_fixture = SimpleNamespace(input_ref=input_ref, bindings={
            "pre-write-sample": {"resourceId": "original-body"},
        }, scope={"replayRequirements": {
            "version": 1, "scriptId": self.gate.gate_id, "assertions": ["original-state"],
            "operations": [
                {"id": "original-open", "kind": "content-open", "sampleKey": "pre-write-sample"},
                {"id": "required-unopened", "kind": "content-open", "sampleKey": "another-sample"},
            ],
        }})
        recorder = DeviceSearchReplayRecorder(self.gate)
        frame_ref = recorder.persist("frame", {
            "model": {"groups": [{"key": "messages", "rows": [
                {"rowKey": "recorded-row"}, {"rowKey": "unopened-row"},
            ]}]},
        })
        owner_ref = recorder.persist("owner", {"selectedRowKey": "recorded-row"})
        open_ref = recorder.persist("open", {"rowKey": "recorded-row"})
        target_ref = recorder.persist("target", {"objectKey": "original-window"})
        recorder.frames.append({
            "name": "original-frame", "frameRef": frame_ref, "ownerObservationRef": owner_ref,
            "viewport": {"width": 520, "height": 720},
            "owner": {"readObservation": {"rows": [
                {"rowKey": "recorded-row", "resource": {"id": "original-body"}},
            ]}},
            "presentation": {"model": {"groups": [{"rows": [
                {"rowKey": "recorded-row"}, {"rowKey": "unopened-row"},
            ]}]}},
        })
        recorder.entries.append({
            "name": "original-open", "rowKey": "recorded-row", "frameRef": frame_ref,
            "originalRequestId": "original-open-id", "originalOpenRef": open_ref,
            "targetObservationRef": target_ref, "ownerObservationRef": owner_ref,
            "returnContext": {"selectedRowKey": "recorded-row", "scrollTop": 17},
            "bodies": [{"id": "original-body", "sampleKey": "pre-write-sample"}],
        })
        before = copy.deepcopy(recorder.entries)
        reference = recorder.publish_journal()
        stored = json.loads((self.run.run_dir / reference["path"]).read_text())["payload"]
        self.assertEqual(stored["entries"][0]["rowId"], "recorded-row")
        self.assertEqual(stored["entries"][0]["bodies"][0]["sampleId"], "pre-write-sample")
        self.assertEqual(stored["entries"][0]["returnContext"]["selectedRowId"], "recorded-row")
        self.assertEqual(stored["frames"][0]["viewport"], {"width": 520, "height": 720})
        self.assertEqual([(gap["stepId"], gap["reason"]) for gap in stored["gaps"]], [
            ("required-unopened", "missing-original-operation"),
            ("original-open", "missing-original-return"),
        ])
        self.assertNotIn("refusals", stored)
        self.assertEqual(recorder.entries, before)
        metadata = self.gate.report.runtime["search"]["originalReplay"]
        self.assertEqual(metadata["gapCount"], 2)
        self.assertNotIn("entries", metadata)
        self.assertNotIn("frames", metadata)
        self.assertEqual(recorder.publish_journal(), reference)
        with self.assertRaisesRegex(GateError, "already frozen"):
            recorder.persist("late-operation", {"rowKey": "late-row"})
        self.gate.visible = Mock()
        with self.assertRaisesRegex(GateError, "already frozen"):
            recorder.record_frame("late-capture")
        self.gate.visible.assert_not_called()

    def test_verified_private_reference_retains_id_without_rewriting_original_receipt(self):
        self.gate.report.runtime = {"search": {"commonFixture": {"receipts": []}}}
        common = fixture.DeviceSearchCommonFixture(self.gate, fixture.social_samples("query", "token"))
        common.input_ref = fixture.persist_fixture_artifact(self.gate, "input", {"samples": []})
        common.actor_scope = {"bob": {"actorId": "author"}}
        common.bind("private-post", {"postIdSha256": fixture.text_digest("post")["sha256"]},
                    resource_id="post", private=True)
        body_digest = fixture.text_digest(common.sample("private-comment").text)
        receipt = {
            "commentIdSha256": fixture.text_digest("comment")["sha256"],
            "postIdSha256": fixture.text_digest("post")["sha256"],
            "textSha256": body_digest["sha256"], "textByteLength": body_digest["byteLength"],
        }
        common.bind("private-comment", receipt, parent_id="post", private=True)
        receipt_ref = self.gate.report.runtime["search"]["commonFixture"]["receipts"][-1]
        receipt_path = self.run.run_dir / receipt_ref["path"]
        original_bytes = receipt_path.read_bytes()
        self.assertIsNone(common.bindings["private-comment"]["resourceId"])
        common.bind_private_reference("private-comment", {"sourceId": "private", "resource": {
            "id": "comment", "kind": "social-comment", "authorityNamespace": "social",
            "parent": {"id": "post", "kind": "social-post"},
            "anchor": {"id": "comment", "kind": "comment"}, "contentRevision": "revision",
        }})
        self.assertEqual(common.bindings["private-comment"]["resourceId"], "comment")
        self.assertEqual(common.bindings["private-comment"]["receipt"], receipt)
        self.assertEqual(receipt_path.read_bytes(), original_bytes)
        self.assertIsNone(json.loads(original_bytes)["payload"]["resourceId"])
        self.assertEqual(json.loads(original_bytes)["payload"]["resourceIdSha256"],
                         fixture.text_digest("comment")["sha256"])


class CommonFixtureTests(unittest.TestCase):
    def setUp(self):
        self.gate = SimpleNamespace(
            gate_id="test-search", clients={"alice": "alice", "bob": "bob"},
            ptids={"alice": "actor-a", "bob": "actor-b"},
            device_ids={"alice": "device-a", "bob": "device-b"}, conversation="conversation",
            manifest={"runId": "suite", "source": {"commit": "source"},
                      "actorManifest": {"path": "actors.json"}},
            report=SimpleNamespace(runtime={"search": {}}, evidence={}),
            replay_required_operations=(
                {"id": "original-open", "kind": "content-open", "sampleKey": "message"},
            ),
            replay_required_assertions={"original-state"},
        )
        self.persisted = []
        self.epoch = 1
        self.env = {
            fixture.RUN_WORKSPACE_ENV: "workspace", fixture.RUN_GATE_ENV: "test-search",
            fixture.RUN_ID_ENV: "run",
        }

        def harness(client, method, payload):
            actor = self.gate.ptids[client]
            if method == "identityState":
                return {"authenticated": True, "actorPtid": actor}
            return {"identity": json.dumps([self.epoch, actor])}

        def persist(gate, name, payload):
            self.persisted.append((name, copy.deepcopy(payload)))
            return {"path": name, "sha256": fixture.text_digest(json.dumps(payload))["sha256"]}

        for patcher in (patch.dict(fixture.os.environ, self.env),
                        patch.object(fixture, "async_harness", side_effect=harness),
                        patch.object(fixture, "persist_fixture_artifact", side_effect=persist)):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.common = fixture.DeviceSearchCommonFixture(self.gate, (
            *fixture.chat_samples("周会 😀\r\n下一行", "token", 21),
            *fixture.social_samples("周会", "token"),
        ))
        self.common.prepare()

    def private_post(self):
        self.common.bind("private-post", {"postIdSha256": fixture.text_digest("post")["sha256"]},
                         resource_id="post", private=True)

    def comment_receipt(self, key="private-comment", resource="comment"):
        digest = fixture.text_digest(self.common.sample(key).text)
        return {
            "commentIdSha256": fixture.text_digest(resource)["sha256"],
            "postIdSha256": fixture.text_digest("post")["sha256"],
            "textSha256": digest["sha256"], "textByteLength": digest["byteLength"],
            "authorPtidSha256": fixture.text_digest("actor-b")["sha256"],
        }

    def test_one_complete_input_exists_before_any_receipt(self):
        self.assertEqual([name for name, _ in self.persisted], ["identities", "input"])
        samples = self.persisted[1][1]["samples"]
        self.assertEqual(len(samples), 23 + 48)
        self.assertEqual(len({item["sampleKey"] for item in samples}), len(samples))
        self.assertEqual(self.common.sample("filler-21").text, "filler-token-021")
        self.assertEqual(self.common.sample("new-private-21").text, "new-private-token-21")
        self.assertEqual(self.common.bindings, {})
        self.assertEqual(self.common.filler_batch(11, 10), {
            "prefix": "filler-token", "startIndex": 11, "count": 10,
        })

    def test_utf8_digest_does_not_normalize_or_count_code_units(self):
        text = self.common.sample("message").text
        self.assertEqual(fixture.text_digest(text)["byteLength"], len(text.encode("utf-8")))
        self.assertNotEqual(fixture.text_digest(text), fixture.text_digest(text.replace("\r\n", "\n")))
        with self.assertRaises(FrozenInstanceError):
            self.common.sample("message").text = "changed"
        with self.assertRaises(TypeError):
            self.common.samples["message"] = fixture.SearchSample("message", "message", "changed")

    def test_same_sample_or_resource_cannot_be_written_twice(self):
        self.common.bind("message", {"messageId": "message"}, resource_id="message")
        with self.assertRaisesRegex(GateError, "same sample twice"):
            self.common.bind("message", {"messageId": "other"}, resource_id="other")
        with self.assertRaisesRegex(GateError, "reused an original resource"):
            self.common.bind("reply", {"messageId": "message"}, resource_id="message", parent_id="message")

    def test_private_body_and_parent_must_match_original_receipt(self):
        self.private_post()
        for field, value in (("textSha256", "0" * 64), ("textByteLength", 0),
                             ("postIdSha256", "0" * 64), ("commentIdSha256", "x" * 64)):
            with self.subTest(field=field), self.assertRaises(GateError):
                self.common.bind("private-comment", {**self.comment_receipt(), field: value},
                                 private=True, parent_id="post")
        self.common.bind("private-comment", self.comment_receipt(), private=True, parent_id="post")
        self.assertIsNone(self.common.bindings["private-comment"]["resourceId"])

    def test_private_query_id_requires_hash_kind_parent_and_authority(self):
        self.private_post()
        self.common.bind("private-comment", self.comment_receipt(), private=True, parent_id="post")
        item = {"sourceId": "private", "resource": {
            "id": "comment", "kind": "social-comment", "authorityNamespace": "social",
            "contentRevision": "revision", "anchor": {"kind": "comment", "id": "comment"},
            "parent": {"id": "post", "kind": "social-post"},
        }}
        for field, value in (("id", "different"), ("kind", "message"),
                             ("authorityNamespace", "messaging"), ("parent", {"id": "different"}),
                             ("contentRevision", ""), ("anchor", {"kind": "post", "id": "comment"})):
            with self.subTest(field=field), self.assertRaisesRegex(GateError, "Query reference"):
                self.common.bind_private_reference("private-comment", {
                    **item, "resource": {**item["resource"], field: value},
                })
        self.common.bind_private_reference("private-comment", item)

    def test_rejected_or_unpersisted_reference_cannot_change_original_binding(self):
        self.private_post()
        self.common.bind("private-comment", self.comment_receipt(), private=True, parent_id="post")
        item = {"sourceId": "private", "resource": {
            "id": "comment", "kind": "social-comment", "authorityNamespace": "social",
            "contentRevision": "revision", "anchor": {"kind": "comment", "id": "comment"},
            "parent": {"id": "post", "kind": "social-post"},
        }}
        binding = copy.deepcopy(self.common.bindings["private-comment"])
        count = len(self.persisted)
        with self.assertRaisesRegex(GateError, "Query reference"):
            self.common.bind_private_reference("private-comment", {
                **item, "resource": {**item["resource"], "id": "different"},
            })
        self.assertEqual(self.common.bindings["private-comment"], binding)
        self.assertEqual(len(self.persisted), count)
        with patch.object(fixture, "persist_fixture_artifact", side_effect=GateError("persistence failed")):
            with self.assertRaisesRegex(GateError, "persistence failed"):
                self.common.bind_private_reference("private-comment", item)
        self.assertEqual(self.common.bindings["private-comment"], binding)
        self.assertEqual(len(self.persisted), count)

    def test_original_readback_requires_exact_author_and_body(self):
        self.private_post()
        self.common.bind("private-comment", self.comment_receipt(), private=True, parent_id="post")
        for field, value in (("authorPtidSha256", "0" * 64), ("textByteLength", 0),
                             ("commentIdSha256", "0" * 64)):
            with self.subTest(field=field), self.assertRaisesRegex(GateError, "sample and author"):
                self.common.verify_readback("private-comment", {**self.comment_receipt(), field: value})
        self.common.verify_readback("private-comment", self.comment_receipt())

    def test_source_or_activation_drift_is_rejected_without_refreezing(self):
        self.common.verify_scope()
        self.epoch = 2
        with self.assertRaisesRegex(GateError, "activation changed"):
            self.common.verify_scope()
        self.epoch = 1
        self.gate.manifest["source"]["commit"] = "different"
        with self.assertRaisesRegex(GateError, "activation changed"):
            self.common.verify_scope()
        self.assertEqual(self.common.scope["source"]["commit"], "source")
        self.assertEqual([name for name, _ in self.persisted], ["identities", "input"])

    def test_duplicate_samples_and_missing_parent_are_rejected(self):
        for samples in (
            (fixture.SearchSample("same", "message", "one"), fixture.SearchSample("same", "message", "two")),
            (fixture.SearchSample("reply", "message", "body", parent_key="missing"),),
        ):
            with self.assertRaisesRegex(GateError, "duplicate samples or missing parents"):
                fixture.DeviceSearchCommonFixture(self.gate, samples)

    def test_prepare_is_explicit_and_cannot_replace_a_frozen_input(self):
        unprepared = fixture.DeviceSearchCommonFixture(self.gate, fixture.chat_samples("text", "token", 1))
        with self.assertRaisesRegex(GateError, "prepared before"):
            unprepared.bind("message", {"messageId": "id"}, resource_id="id")
        with self.assertRaisesRegex(GateError, "cannot replace"):
            self.common.prepare()
        self.assertEqual([name for name, _ in self.persisted], ["identities", "input"])


if __name__ == "__main__":
    unittest.main()
