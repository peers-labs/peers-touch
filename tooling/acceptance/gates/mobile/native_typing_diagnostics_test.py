from __future__ import annotations

import base64
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from tooling.acceptance.core import DriverError, GateError
from tooling.acceptance.core.evidence_store import ArtifactRef, ArtifactSession, EvidenceStore
from tooling.acceptance.gates.mobile.native_typing_diagnostics import (
    START, STOP, NativeTypingDiagnostics, observe_native_typing,
    project_records, stream_event_type,
)


class NativeTypingDiagnosticsTests(unittest.TestCase):
    def test_all_directions_keep_distinct_artifacts_in_the_original_parent_run(self):
        paths = [
            f"diagnostics/typing-{kind}-{direction}.json"
            for kind in ("direct", "group")
            for direction in ("forward", "reverse")
        ]
        diagnostic = Mock()
        diagnostic.close.side_effect = [
            {"clients": {}, "cleanupFailures": [], "supportingOnly": True,
             "scenario": path}
            for path in paths
        ]
        with tempfile.TemporaryDirectory() as temporary:
            store = EvidenceStore(
                Path(temporary) / "evidence", worktree=Path(temporary) / "worktree",
            )
            with store.begin_run("mobile-simulator-chat-e2e", source={}) as parent:
                with (
                    patch.dict(os.environ, parent.subprocess_environment({}), clear=True),
                    patch("tooling.acceptance.gates.mobile.native_typing_diagnostics.NativeTypingDiagnostics",
                          return_value=diagnostic),
                    ArtifactSession(
                        repo_root=store.worktree, gate_id="mobile-simulator-chat-e2e",
                    ) as artifacts,
                ):
                    self.assertEqual(artifacts.run_id, parent.run_id)
                    for path in paths:
                        self.assertEqual(
                            observe_native_typing(
                                artifacts=artifacts, sessions=(), path=path,
                                exercise=lambda: {"visibleTyping": True},
                            ),
                            {"visibleTyping": True},
                        )
                parent.collect_existing_artifacts()
                manifest = parent.finalize(result={"status": "passed"})
                store.verify_run_inventory(manifest)
                self.assertEqual(set(manifest["artifacts"]), set(paths))
                for path in paths:
                    reference = ArtifactRef.from_dict(manifest["artifacts"][path])
                    self.assertEqual(store.read_json(reference)["scenario"], path)
            self.assertEqual(diagnostic.start.call_count, 4)
            self.assertEqual(diagnostic.close.call_count, 4)

    def test_construction_does_not_start_schema_compilation_or_client_io(self):
        session = Mock()
        with patch("tooling.acceptance.gates.mobile.native_typing_diagnostics.stream_event_type") as compile:
            NativeTypingDiagnostics((session,))
        compile.assert_not_called()
        session.execute_async_script.assert_not_called()

    def test_original_schema_decodes_fragmented_typing_without_other_payloads(self):
        event_type = stream_event_type()
        typing = event_type(event_id="opaque-cursor", ts_unix_ms=12)
        typing.typing.session_ulid = "conversation"
        typing.typing.from_actor_ptid = "sender"
        typing.typing.typing = True
        message = event_type()
        message.message.ciphertext = b"unrelated-private-payload"
        wire = b"".join(
            b"data: " + base64.b64encode(event.SerializeToString()) + b"\r\n\r\n"
            for event in (message, typing)
        )
        snapshot = {
            "overflow": False,
            "records": [
                {"kind": "realtime", "streamId": "existing", "state": "chunk",
                 "observedAtMs": 20, "chunkBytes": list(part)}
                for part in (wire[:8], wire[8:-1], wire[-1:])
            ],
        }
        result = project_records(snapshot, event_type)
        frames = [row for row in result["records"] if row["kind"] == "typing-ingress"]
        self.assertEqual(len(frames), 1)
        self.assertEqual(frames[0]["conversationId"], "conversation")
        self.assertTrue(frames[0]["isTyping"])
        self.assertNotIn("chunkBytes", json.dumps(result))
        self.assertNotIn("unrelated-private-payload", json.dumps(result))
        self.assertNotIn("ciphertext", json.dumps(result))

    def test_malformed_frame_does_not_erase_later_typing(self):
        event_type = stream_event_type()
        event = event_type()
        event.typing.typing = False
        wire = b"data: !invalid!\n\ndata: " + base64.b64encode(event.SerializeToString()) + b"\n\n"
        result = project_records({
            "records": [{"kind": "realtime", "streamId": "original", "state": "chunk",
                         "observedAtMs": 1, "chunkBytes": list(wire)}],
            "overflow": True,
        }, event_type)
        self.assertTrue(result["overflow"])
        self.assertEqual([row["kind"] for row in result["records"]],
                         ["realtime", "decode-error", "typing-ingress"])

    def test_partial_start_closes_both_clients_and_preserves_start_failure(self):
        first = Mock(client_id="first")
        second = Mock(client_id="second")
        empty = {"records": [], "overflow": False}
        first.execute_async_script.side_effect = [{"started": True}, empty]
        second.execute_async_script.side_effect = [{"started": False}, empty]
        artifacts, exercise = Mock(), Mock()
        with self.assertRaisesRegex(DriverError, "did not start"):
            observe_native_typing(
                artifacts=artifacts, sessions=(first, second), path="diagnostic.json",
                exercise=exercise,
            )
        exercise.assert_not_called()
        for client in (first, second):
            self.assertEqual(client.execute_async_script.call_args_list[-1].args[0], STOP)
        report = artifacts.write_json.call_args.args[1]
        self.assertEqual(set(report["clients"]), {"first", "second"})
        self.assertEqual(report["cleanupFailures"], [])

    def test_typing_failure_survives_supporting_artifact_failure(self):
        diagnostic = Mock()
        diagnostic.close.return_value = {"clients": {}, "cleanupFailures": []}
        primary = GateError("fresh visible typing failed")
        with (
            patch("tooling.acceptance.gates.mobile.native_typing_diagnostics.NativeTypingDiagnostics",
                  return_value=diagnostic),
            self.assertRaises(GateError) as caught,
        ):
            observe_native_typing(
                artifacts=Mock(write_json=Mock(side_effect=OSError("write failed"))),
                sessions=(), path="diagnostic.json", exercise=Mock(side_effect=primary),
            )
        self.assertIs(caught.exception, primary)
        diagnostic.close.assert_called_once()
        self.assertIn("OSError", primary.__notes__[0])

    def test_success_cannot_hide_listener_cleanup_failure(self):
        diagnostic = Mock()
        diagnostic.close.return_value = {
            "clients": {}, "cleanupFailures": [{"client": "first", "errorType": "OSError"}],
        }
        artifacts = Mock()
        with (
            patch("tooling.acceptance.gates.mobile.native_typing_diagnostics.NativeTypingDiagnostics",
                  return_value=diagnostic),
            self.assertRaisesRegex(DriverError, "cleanup failed"),
        ):
            observe_native_typing(
                artifacts=artifacts, sessions=(), path="diagnostic.json",
                exercise=lambda: {"matchedAtMs": 1},
            )
        artifacts.write_json.assert_called_once()

    def test_incomplete_snapshot_has_explicit_driver_failure_instead_of_key_error(self):
        with self.assertRaisesRegex(DriverError, "invalid snapshot"):
            project_records({"cleanupError": "Typing diagnostic owner changed"}, stream_event_type())

    def test_javascript_observes_with_readonly_native_invoke_and_closes_on_every_exit(self):
        script = r"""
const assert = require('node:assert/strict');
const {start, stop} = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
global.window = {};
let callback, listens = 0, unlistens = 0, removed = 0;
let failListen = false, failUnlisten = false;
let response = Promise.resolve({submitted: true});
const original = (command, args) => {
  if (command === 'plugin:event|listen') {
    listens++; return failListen ? Promise.reject(Error('listen failed')) : Promise.resolve(17);
  }
  if (command === 'plugin:event|unlisten') {
    unlistens++; return failUnlisten ? Promise.reject(Error('unlisten failed')) : Promise.resolve();
  }
  return response;
};
window.__TAURI_INTERNALS__ = {
  transformCallback: value => { callback = value; return 23; },
  unregisterCallback: () => { removed++; }
};
// Tauri core.js uses defineProperty without writable/configurable.
Object.defineProperty(window.__TAURI_INTERNALS__, 'invoke', {value: original});
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener: () => {}};
const run = source => new Promise(resolve => new Function(source)('owner', resolve));
(async () => {
  assert.equal((await run(start)).started, true);
  const result = window.__TAURI_INTERNALS__.invoke('messaging_submit_typing', {
    input: {conversationId: 'conversation', isTyping: true, accessToken: 'PRIVATE'}
  });
  assert.equal(result, response);
  await result;
  callback({payload: {kind: 'chunk', streamId: 'original', chunkBytes: [10, 10]}});
  const snapshot = await run(stop);
  assert.equal(window.__TAURI_INTERNALS__.invoke, original);
  assert.equal(window.owner, undefined);
  assert.equal(listens, 1); assert.equal(unlistens, 1); assert.equal(removed, 1);
  assert.deepEqual(snapshot.records.map(row => row.kind), ['realtime']);
  assert.equal(JSON.stringify(snapshot).includes('PRIVATE'), false);
  await run(start);
  const nativeError = {code: 'MOBILE_MESSAGING', message: 'authority rejected', token: 'PRIVATE'};
  response = Promise.reject(nativeError);
  const rejected = window.__TAURI_INTERNALS__.invoke('messaging_submit_typing', {
    input: {conversationId: 'conversation', isTyping: false}
  });
  assert.equal(rejected, response);
  await rejected.catch(() => {});
  const failed = await run(stop);
  assert.deepEqual(failed.records, []);
  assert.equal(JSON.stringify(failed).includes('PRIVATE'), false);
  await run(start);
  callback({payload: {kind: 'chunk', streamId: 'original', chunkBytes: [10, 10]}});
  failUnlisten = true;
  const cleanupFailed = await run(stop);
  assert.equal(cleanupFailed.cleanupError, 'Native diagnostic unlisten failed');
  assert.equal(cleanupFailed.records.length, 1);
  assert.equal(window.owner, undefined);
  assert.equal(removed, 3);
  failUnlisten = false;
  failListen = true;
  assert.equal((await run(start)).started, false);
  await run(stop);
  assert.equal(window.owner, undefined);
  assert.equal(removed, 4);
  window.__TAURI_INTERNALS__.transformCallback = () => { throw Error('callback setup failed'); };
  assert.equal((await run(start)).started, false);
  await run(stop);
  assert.equal(window.__TAURI_INTERNALS__.invoke, original);
  assert.equal(window.owner, undefined);
  console.log(JSON.stringify({ok: true}));
})().catch(error => { console.error(error); process.exitCode = 1; });
"""
        result = subprocess.run(
            ["node", "-e", script], input=json.dumps({"start": START, "stop": STOP}),
            capture_output=True, text=True, check=False, timeout=10,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"ok": True})


if __name__ == "__main__":
    unittest.main()
